const core = require('../core');
const { rebuildShopping } = require('./shopping');

const db = core.db;

function mergeOrderItems(items, extra) {
    const merged = JSON.parse(JSON.stringify(items || []));
    (extra || []).forEach((it) => {
        const hit = merged.find((m) => m.dishId === it.dishId);
        if (hit) {
            hit.count += Number(it.count) || 1;
            if (it.name) hit.name = String(it.name).slice(0, 40);
        } else {
            merged.push({
                dishId: it.dishId,
                name: String(it.name || '').slice(0, 40),
                count: Number(it.count) || 1,
            });
        }
    });
    return merged;
}

async function orderCreate(openid, data) {
    const items = (data.items || [])
        .map((it) => ({
            dishId: it.dishId,
            // 菜名快照：订单详情、打卡页、历史列表都不用再为显示名字去拉整份菜谱
            name: String(it.name || '').slice(0, 40),
            count: Number(it.count) || 1,
        }))
        .filter((it) => it.dishId);
    if (items.length === 0) core.fail('INVALID', '点菜单不能为空');
    const missing = items.filter((it) => !it.name).map((it) => it.dishId);
    if (missing.length > 0) {
        const dishes = await core.fetchByIds('dishes', missing);
        const nameMap = {};
        dishes.forEach((d) => (nameMap[d._id] = d.name));
        items.forEach((it) => {
            if (!it.name) it.name = nameMap[it.dishId] || '';
        });
    }
    const seq = await core.nextOrderSeq();
    const doc = {
        seq,
        mealDate: core.normalizeName(data.mealDate) || core.todayStr(),
        mealType: core.MEAL_TYPES.indexOf(data.mealType) >= 0 ? data.mealType : '晚餐',
        note: String(data.note || '').slice(0, 100),
        orderedBy: openid,
        chef: data.chef || openid,
        items,
        status: '进行中',
        createdAt: core.now(),
        updatedAt: core.now(),
        closedAt: null,
    };
    const res = await db.collection('orders').add({ data: doc });
    await require('./cart').cartClear();
    await rebuildShopping();
    return { _id: res._id, seq };
}

// 轻量列表：进行中的单全给，已开饭的只给最近 N 条（之前每次拉 2000 条）
async function orderLight(openid, data) {
    const limit = Math.min(Math.max(Number(data.limit) || 60, 1), 200);
    const [recent, active, total] = await Promise.all([
        db.collection('orders').orderBy('createdAt', 'desc').limit(limit).get(),
        core.fetchAll('orders', { where: { status: '进行中' } }),
        db.collection('orders').count(),
    ]);
    const seen = new Set();
    const orders = [];
    active.forEach((o) => {
        seen.add(o._id);
        orders.push(o);
    });
    recent.data.forEach((o) => {
        if (seen.has(o._id)) return;
        seen.add(o._id);
        orders.push(o);
    });
    // 轻量指纹：与调用方传的 limit 无关（之前 20 条和 60 条算出的指纹不同，
    // 轮询每一轮都判定「有更新」，等于每 20 秒全量刷一次）。
    // 订单只会新增 / 关闭 / 撤销，这三件事都会让总数、最近时间或进行中数量变化。
    const latest = recent.data.reduce(
        (mx, o) => Math.max(mx, o.updatedAt || 0, o.closedAt || 0, o.createdAt || 0),
        0
    );
    const activeMax = active.reduce((mx, o) => Math.max(mx, o.updatedAt || 0, o.createdAt || 0), 0);
    const version = [total.total, latest, active.length, activeMax].join(':');
    return { orders, total: total.total, hasMore: total.total > orders.length, version };
}

// 兼容旧调用方
async function orderList(openid, data) {
    return orderLight(openid, Object.assign({ limit: 200 }, data));
}

async function orderDetail(openid, data) {
    const res = await db.collection('orders').doc(data._id).get();
    return { order: res.data };
}

async function orderAddItems(openid, data) {
    const ref = db.collection('orders').doc(data.orderId);
    const old = await ref.get();
    if (old.data.status !== '进行中') core.fail('INVALID', '该单已开饭，不能再加菜');
    await ref.update({
        data: { items: mergeOrderItems(old.data.items, data.items), updatedAt: core.now() },
    });
    await rebuildShopping();
    return {};
}

async function orderUpdate(openid, data) {
    const patch = {};
    ['mealDate', 'mealType', 'note', 'chef'].forEach((k) => {
        if (data.data && data.data[k] !== undefined) patch[k] = data.data[k];
    });
    if (patch.mealType && core.MEAL_TYPES.indexOf(patch.mealType) < 0) delete patch.mealType;
    const ref = db.collection('orders').doc(data.orderId);
    const old = await ref.get();
    if (old.data.status !== '进行中') core.fail('INVALID', '该单已开饭，不能修改');
    await ref.update({ data: Object.assign({}, patch, { updatedAt: core.now() }) });
    return {};
}

async function orderCancel(openid, data) {
    const ref = db.collection('orders').doc(data.orderId);
    const old = await ref.get();
    if (old.data.status !== '进行中') core.fail('INVALID', '已开饭的单不能撤');
    await ref.remove(); // 撤单不占号：是当前最大号就把计数器退回去
    await core.releaseOrderSeq(old.data.seq);
    await rebuildShopping();
    return {};
}

// 开饭关单：幂等——重复点、打卡后自动关单都不会报错
async function orderClose(openid, data) {
    const ref = db.collection('orders').doc(data.orderId);
    const old = await ref.get();
    if (old.data.status !== '进行中') return { alreadyClosed: true };
    await ref.update({ data: { status: '已开饭', closedAt: core.now(), updatedAt: core.now() } });
    await rebuildShopping();
    return { closed: true };
}

// 再来一单：复制一份新单（编号递增）
async function orderReorder(openid, data) {
    const old = await db.collection('orders').doc(data.orderId).get();
    return orderCreate(openid, {
        mealDate: core.todayStr(),
        mealType: old.data.mealType,
        note: old.data.note,
        chef: old.data.chef,
        items: old.data.items,
    });
}

module.exports = {
    orderCreate,
    orderLight,
    orderList,
    orderDetail,
    orderAddItems,
    orderUpdate,
    orderCancel,
    orderClose,
    orderReorder,
};
