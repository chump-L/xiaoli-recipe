const core = require('../core');

const db = core.db;

async function cartDoc() {
    try {
        const res = await db.collection('cart').doc('shared').get();
        return res.data;
    } catch (e) {
        const doc = { _id: 'shared', items: [], updatedAt: core.now() };
        try {
            await db.collection('cart').add({ data: doc });
        } catch (e2) {
            // 并发创建，忽略
        }
        return doc;
    }
}

async function cartSave(items) {
    await db
        .collection('cart')
        .doc('shared')
        .set({ data: { items, updatedAt: core.now() } });
    return { items };
}

async function cartGet() {
    const doc = await cartDoc();
    return { items: doc.items || [] };
}

async function cartAdd(openid, data) {
    const doc = await cartDoc();
    const items = doc.items || [];
    const dishId = data.dishId;
    // 顺带存菜名快照：确认页/下单页不用再为了显示名字拉一整份菜谱列表
    let name = String(data.name || '').slice(0, 40);
    if (!name) {
        const d = await db
            .collection('dishes')
            .doc(dishId)
            .get()
            .catch(() => null);
        name = (d && d.data && d.data.name) || '';
    }
    const hit = items.find((it) => it.dishId === dishId);
    if (hit) {
        hit.count += Number(data.count) || 1;
        hit.updatedBy = openid;
        if (name) hit.name = name;
    } else {
        items.push({ dishId, name, count: Number(data.count) || 1, updatedBy: openid });
    }
    return cartSave(items);
}

async function cartSetCount(openid, data) {
    const doc = await cartDoc();
    let items = doc.items || [];
    const count = Number(data.count);
    if (!count || count <= 0) {
        items = items.filter((it) => it.dishId !== data.dishId);
    } else {
        const hit = items.find((it) => it.dishId === data.dishId);
        if (hit) {
            hit.count = count;
            hit.updatedBy = openid;
        }
    }
    return cartSave(items);
}

// 一次写完确认页上的所有改动：避免连点 +/− 时多个请求乱序，最终份数错乱
async function cartSetMany(openid, data) {
    const doc = await cartDoc();
    const items = doc.items || [];
    const byId = {};
    items.forEach((it) => (byId[it.dishId] = it));
    (Array.isArray(data.items) ? data.items : []).forEach((row) => {
        const dishId = row && row.dishId;
        if (!dishId) return;
        const count = Number(row.count);
        if (!count || count <= 0) {
            delete byId[dishId];
            return;
        }
        if (byId[dishId]) {
            byId[dishId].count = count;
            byId[dishId].updatedBy = openid;
            if (row.name) byId[dishId].name = String(row.name).slice(0, 40);
        } else {
            byId[dishId] = {
                dishId,
                name: String(row.name || '').slice(0, 40),
                count,
                updatedBy: openid,
            };
        }
    });
    // 保持原有顺序，新增的排在后面
    const next = items.map((it) => byId[it.dishId]).filter(Boolean);
    Object.keys(byId).forEach((id) => {
        if (!items.some((it) => it.dishId === id)) next.push(byId[id]);
    });
    return cartSave(next);
}

async function cartClear() {
    return cartSave([]);
}

module.exports = { cartGet, cartAdd, cartSetCount, cartSetMany, cartClear };
