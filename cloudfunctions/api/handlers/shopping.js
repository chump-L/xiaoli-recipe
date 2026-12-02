const core = require('../core');
const { parseAmount, canonUnit } = require('../amount');

const db = core.db;

async function shoppingDoc() {
    try {
        const res = await db.collection('shopping').doc('shared').get();
        return res.data;
    } catch (e) {
        const doc = { _id: 'shared', items: [], pantry: [], suppress: {}, sig: '', updatedAt: core.now() };
        try {
            await db.collection('shopping').add({ data: doc });
        } catch (e2) {
            // 并发创建，忽略
        }
        return doc;
    }
}

// 把一条原料的用量拆成「数值 + 量词」，拆不出来就当模糊文本
function resolveAmount(row) {
    const unitText = core.normalizeName(row.unit);
    const raw = row.amount;
    const numeric =
        raw !== '' && raw !== null && raw !== undefined && !isNaN(Number(raw));
    if (numeric) return { value: Number(raw), unit: canonUnit(unitText), text: '' };
    const parsed = parseAmount(raw);
    if (parsed) return { value: parsed.value, unit: parsed.unit, text: '' };
    const t = core.normalizeName(raw);
    return { value: null, unit: canonUnit(unitText), text: t || '适量' };
}

function itemKey(name, unit) {
    return name + '|' + (unit || '');
}

/**
 * 按当前「进行中」的点菜单重算买菜清单。
 * - 同名同量词的用量累加（「300g」+「200g」= 500g，之前只会并列成文本）
 * - 勾选状态、「家里有」按 名字+量词 继承，重算不会丢
 * - 刚「清掉已买」的条目在点菜单没变之前不再冒出来（suppress + 订单指纹）
 */
async function rebuildShopping() {
    const active = await core.fetchAll('orders', { where: { status: '进行中' } });
    const dishIds = new Set();
    const portions = {}; // dishId -> 总份数
    active.forEach((o) =>
        (o.items || []).forEach((it) => {
            portions[it.dishId] = (portions[it.dishId] || 0) + (it.count || 1);
            dishIds.add(it.dishId);
        })
    );
    // 订单指纹：点菜单变了，之前「清掉已买」的抑制就自动失效
    const sig = Object.keys(portions)
        .sort()
        .map((id) => id + 'x' + portions[id])
        .join(',');

    const dishMap = {};
    if (dishIds.size > 0) {
        const dishes = await core.fetchByIds('dishes', Array.from(dishIds));
        dishes.forEach((d) => (dishMap[d._id] = d));
    }

    const merged = {};
    Object.keys(portions).forEach((dishId) => {
        const dish = dishMap[dishId];
        if (!dish) return;
        const n = portions[dishId];
        const ing = dish.ingredients || {};
        ['main', 'aux', 'sauce'].forEach((kind) => {
            (ing[kind] || []).forEach((row) => {
                const name = core.normalizeName(row.name);
                if (!name) return;
                const a = resolveAmount(row);
                const key = itemKey(name, a.unit);
                if (!merged[key]) {
                    merged[key] = {
                        name,
                        unit: a.unit,
                        amount: 0,
                        hasAmount: false,
                        texts: [],
                        fromDish: [],
                    };
                }
                const m = merged[key];
                if (m.fromDish.indexOf(dish.name) < 0) m.fromDish.push(dish.name);
                if (a.value !== null) {
                    m.amount += a.value * n;
                    m.hasAmount = true;
                } else if (m.texts.indexOf(a.text) < 0) {
                    m.texts.push(a.text);
                }
            });
        });
    });

    const oldDoc = await shoppingDoc();
    const oldItems = oldDoc.items || [];
    const pantrySet = new Set((oldDoc.pantry || []).map(core.normalizeName).filter(Boolean));
    const oldSuppress = oldDoc.suppress || {};
    const nextSuppress = {};
    Object.keys(oldSuppress).forEach((k) => {
        if (oldSuppress[k] === sig) nextSuppress[k] = sig; // 订单没变才继续抑制
    });
    const oldChecked = {};
    const oldIds = {};
    oldItems.forEach((it) => {
        const k = itemKey(it.name, it.unit);
        oldChecked[k] = it.checked === true;
        if (it.id) oldIds[k] = it.id;
    });

    const items = Object.keys(merged)
        .filter((key) => !nextSuppress[key])
        .sort((a, b) => merged[a].name.localeCompare(merged[b].name, 'zh'))
        .map((key) => {
            const m = merged[key];
            return {
                id: oldIds[key] || core.itemId(),
                name: m.name,
                unit: m.unit,
                amount: m.hasAmount ? Math.round(m.amount * 100) / 100 : null,
                text: m.texts.join('/'),
                fromDish: m.fromDish,
                checked: oldChecked[key] === true,
                pantry: pantrySet.has(m.name),
            };
        });

    // 手动补的条目（fromDish 为空）不属于任何点菜单，重算时必须留着，
    // 否则「顺手加一瓶洗洁精」会在家人一下单就消失。
    const manual = oldItems.filter((it) => {
        if (!it || !it.name) return false;
        if (it.fromDish && it.fromDish.length) return false;
        const key = itemKey(core.normalizeName(it.name), it.unit);
        if (nextSuppress[key]) return false; // 刚「清掉已买」的不再冒出来
        return true;
    });
    manual.forEach((it) => {
        const key = itemKey(core.normalizeName(it.name), it.unit);
        const hit = items.find((row) => itemKey(row.name, row.unit) === key);
        if (hit) {
            // 和菜谱算出来的同名同量词合并，别把用户手动加的量吞掉
            if (it.amount !== null && it.amount !== undefined && hit.amount !== null) {
                hit.amount = Math.round((Number(hit.amount) + Number(it.amount)) * 100) / 100;
            }
            if (it.text && String(hit.text || '').indexOf(it.text) < 0) {
                hit.text = hit.text ? hit.text + '/' + it.text : it.text;
            }
            hit.checked = hit.checked || it.checked === true;
            return;
        }
        items.push(Object.assign({}, it, { fromDish: [], pantry: pantrySet.has(it.name) }));
    });

    await db.collection('shopping').doc('shared').set({
        data: {
            items,
            pantry: Array.from(pantrySet),
            suppress: nextSuppress,
            sig,
            updatedAt: core.now(),
        },
    });
    return items;
}

async function shoppingGet() {
    let doc;
    try {
        doc = await shoppingDoc();
    } catch (e) {
        const items = await rebuildShopping();
        return { items, pantry: [], updatedAt: 0 };
    }
    const raw = doc.items || [];
    // 老数据没有 id：补上并落库，之后两个人并发勾选也不会改错行
    let fixed = raw;
    if (raw.some((it) => !it.id)) {
        fixed = raw.map((it) => (it.id ? it : Object.assign({}, it, { id: core.itemId() })));
        await db.collection('shopping').doc('shared').update({ data: { items: fixed } });
    }
    return { items: fixed, pantry: doc.pantry || [], updatedAt: doc.updatedAt || 0 };
}

// 标记「家里有」：常备调料/库存，买菜清单不再提醒，重算也不会丢
async function shoppingSetPantry(openid, data) {
    const name = core.normalizeName(data.name);
    if (!name) core.fail('INVALID', '名称不能为空');
    const on = data.pantry === true;
    const doc = await shoppingDoc();
    const items = doc.items || [];
    let pantry = (doc.pantry || []).map(core.normalizeName).filter(Boolean);
    if (on && pantry.indexOf(name) < 0) pantry.push(name);
    if (!on) pantry = pantry.filter((n) => n !== name);
    const nextItems = items.map((it) =>
        it.name === name ? Object.assign({}, it, { pantry: on }) : it
    );
    await db.collection('shopping').doc('shared').update({
        data: { items: nextItems, pantry, updatedAt: core.now() },
    });
    return { pantry };
}

// 定位清单行：优先稳定 id，其次名字，最后才退回下标（兼容旧前端）
function locateItem(items, data) {
    let idx = -1;
    if (data.id) idx = items.findIndex((it) => it.id === data.id);
    if (idx < 0 && data.name) {
        const name = core.normalizeName(data.name);
        idx = items.findIndex((it) => it.name === name);
    }
    if (idx < 0) idx = Number(data.index);
    if (!(idx >= 0 && idx < items.length)) {
        core.fail('STALE', '清单刚被改过，请刷新后再试');
    }
    return idx;
}

async function shoppingSetCheck(openid, data) {
    const checked = data.checked === true;
    const doc = await shoppingDoc();
    const items = doc.items || [];
    const idx = locateItem(items, data);
    const patch = {};
    patch['items.' + idx + '.checked'] = checked;
    patch.updatedAt = core.now();
    await db.collection('shopping').doc('shared').update({ data: patch });
    return { index: idx, updatedAt: patch.updatedAt };
}

// 手动补一条：同名同量词合并进已有行，不再出现两行「鸡蛋」
async function shoppingAdd(openid, data) {
    const name = core.normalizeName(data.name);
    if (!name) core.fail('INVALID', '名称不能为空');
    const a = resolveAmount({ amount: data.amount, unit: data.unit });
    const doc = await shoppingDoc();
    const items = doc.items || [];
    const key = itemKey(name, a.unit);
    let hit = items.find(
        (it) => core.normalizeName(it.name) === name && (it.unit || '') === (a.unit || '')
    );
    // 只写了名字没写用量：并进同名且同样是「适量」的那一行
    if (!hit && a.value === null) {
        hit = items.find((it) => core.normalizeName(it.name) === name && it.amount === null);
    }
    if (hit) {
        if (a.value !== null) {
            hit.amount = Math.round(((Number(hit.amount) || 0) + a.value) * 100) / 100;
        } else if (a.text && String(hit.text || '').indexOf(a.text) < 0) {
            hit.text = hit.text ? hit.text + '/' + a.text : a.text;
        }
    } else {
        items.push({
            id: core.itemId(),
            name,
            unit: a.unit,
            amount: a.value,
            text: a.value === null ? a.text : '',
            fromDish: [],
            checked: false,
            pantry: false,
        });
    }
    // 手动补的东西，之前「清掉已买」的抑制要解除
    const suppress = Object.assign({}, doc.suppress || {});
    delete suppress[key];
    if (hit) delete suppress[itemKey(hit.name, hit.unit)];
    await db.collection('shopping').doc('shared').update({
        data: { items, suppress, updatedAt: core.now() },
    });
    return { duplicate: !!hit, name };
}

async function shoppingRemove(openid, data) {
    const doc = await shoppingDoc();
    const items = doc.items || [];
    const idx = locateItem(items, data);
    items.splice(idx, 1);
    await db.collection('shopping').doc('shared').update({
        data: { items, updatedAt: core.now() },
    });
    return {};
}

// 清掉已买：不是简单删除，而是「这一轮别再提醒」——点菜单不变就不会再冒出来
async function shoppingClearChecked() {
    const doc = await shoppingDoc();
    const items = doc.items || [];
    const sig = doc.sig || '';
    const suppress = Object.assign({}, doc.suppress || {});
    const kept = [];
    items.forEach((it) => {
        if (it.checked) suppress[itemKey(it.name, it.unit)] = sig;
        else kept.push(it);
    });
    await db.collection('shopping').doc('shared').update({
        data: { items: kept, suppress, updatedAt: core.now() },
    });
    return { removed: items.length - kept.length };
}

async function shoppingRebuild() {
    const items = await rebuildShopping();
    return { items };
}

module.exports = {
    rebuildShopping,
    shoppingGet,
    shoppingSetPantry,
    shoppingSetCheck,
    shoppingAdd,
    shoppingRemove,
    shoppingClearChecked,
    shoppingRebuild,
};
