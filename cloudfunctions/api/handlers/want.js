/**
 * 想吃清单：两个人把「突然想吃的」记下来，点菜时不用再互相问。
 * 单条文档 wants/shared + items 数组，和菜篮/买菜清单同一套模型，读一次就够。
 */
const core = require('../core');

const db = core.db;
const MAX_ITEMS = 60;

async function wantDoc() {
    try {
        const res = await db.collection('wants').doc('shared').get();
        return res.data;
    } catch (e) {
        const doc = { _id: 'shared', items: [], updatedAt: core.now() };
        try {
            await db.collection('wants').add({ data: doc });
        } catch (e2) {
            // 并发创建，忽略
        }
        return doc;
    }
}

async function saveItems(items) {
    await db
        .collection('wants')
        .doc('shared')
        .set({ data: { items, updatedAt: core.now() } });
    return { items };
}

async function wantList() {
    const doc = await wantDoc();
    // 没吃完的排前面，新记的在上
    const items = (doc.items || []).slice().sort((a, b) => {
        if (!!a.done !== !!b.done) return a.done ? 1 : -1;
        return (b.addedAt || 0) - (a.addedAt || 0);
    });
    return { items };
}

async function wantAdd(openid, data) {
    const name = core.normalizeName(data.name).slice(0, 20);
    if (!name) core.fail('INVALID', '先写个菜名吧');
    const dishId = core.normalizeName(data.dishId);
    const doc = await wantDoc();
    const items = doc.items || [];
    // 同名的还没吃，就不重复记
    const hit = items.find((it) => !it.done && core.normalizeName(it.name) === name);
    if (hit) return { duplicate: true, items };
    if (items.filter((it) => !it.done).length >= MAX_ITEMS) {
        core.fail('INVALID', '想吃清单太长了，先吃掉几道吧');
    }
    items.push({
        id: core.itemId(),
        dishId,
        name,
        addedBy: openid,
        addedAt: core.now(),
        done: false,
    });
    return saveItems(items);
}

async function wantSetDone(openid, data) {
    const id = core.normalizeName(data.id);
    if (!id) core.fail('INVALID', '缺少条目');
    const doc = await wantDoc();
    const items = (doc.items || []).map((it) =>
        it.id === id ? Object.assign({}, it, { done: data.done === true, doneAt: core.now() }) : it
    );
    return saveItems(items);
}

async function wantRemove(openid, data) {
    const id = core.normalizeName(data.id);
    if (!id) core.fail('INVALID', '缺少条目');
    const doc = await wantDoc();
    const items = (doc.items || []).filter((it) => it.id !== id);
    return saveItems(items);
}

async function wantClearDone() {
    const doc = await wantDoc();
    const items = (doc.items || []).filter((it) => !it.done);
    return saveItems(items);
}

module.exports = {
    wantList,
    wantAdd,
    wantSetDone,
    wantRemove,
    wantClearDone,
};
