const core = require('../core');
const { rebuildShopping } = require('./shopping');

const db = core.db;
const _ = core._;

async function logCreate(openid, data) {
    const items = (Array.isArray(data.items) ? data.items : [])
        .filter((it) => it.dishId)
        .map((it) => ({
            dishId: it.dishId,
            // 存名字快照：菜谱以后被删掉，历史记录和日历里还知道这顿吃的是什么
            name: String(it.name || '').slice(0, 40),
            rating: Math.min(5, Math.max(0, Number(it.rating) || 0)),
            note: String(it.note || '').slice(0, 100),
        }));
    if (items.length === 0) core.fail('INVALID', '打卡至少要有一道菜');

    // 老前端没传菜名时补一次，别让历史记录留空
    const missing = items.filter((it) => !it.name).map((it) => it.dishId);
    if (missing.length > 0) {
        const dishes = await core.fetchByIds('dishes', missing);
        const map = {};
        dishes.forEach((d) => (map[d._id] = d.name));
        items.forEach((it) => {
            if (!it.name) it.name = map[it.dishId] || '';
        });
    }

    const orderId = core.normalizeName(data.orderId);
    let order = null;
    if (orderId) {
        order = await db
            .collection('orders')
            .doc(orderId)
            .get()
            .then((r) => r.data)
            .catch(() => null);
        // 同一单只记一次：之前从打卡页返回再进一次就会多出一条，统计全翻倍
        const existed = await db.collection('logs').where({ orderId }).limit(1).get();
        if (existed.data.length > 0) core.fail('DUP', '这单已经打过卡啦');
    }

    const doc = {
        // 没有关联点菜单时就不写这个字段：唯一索引下多条空字符串会互相冲突
        items,
        orderSeq: order && order.seq ? order.seq : 0,
        photos: Array.isArray(data.photos) ? data.photos : [],
        note: String(data.note || '').slice(0, 120),
        chef: data.chef || openid,
        cookDate: core.normalizeName(data.cookDate) || core.todayStr(),
        createdBy: openid,
        createdAt: core.now(),
    };
    if (orderId) doc.orderId = orderId;
    const res = await db.collection('logs').add({ data: doc });

    // 打卡即开饭：服务端一把关单，不依赖前端再补一次请求（前端中途退出也不会漏）
    if (order && order.status === '进行中') {
        await db
            .collection('orders')
            .doc(orderId)
            .update({ data: { status: '已开饭', closedAt: core.now(), updatedAt: core.now() } });
        await rebuildShopping();
    }
    return { _id: res._id, orderSeq: doc.orderSeq };
}

async function logList(openid, data) {
    const limit = Math.min(Number(data.limit) || 50, 200);
    const res = await db
        .collection('logs')
        .orderBy('createdAt', 'desc')
        .limit(limit)
        .get();
    return { logs: res.data };
}

async function logByOrder(openid, data) {
    const orderId = core.normalizeName(data.orderId);
    if (!orderId) return { log: null };
    const res = await db.collection('logs').where({ orderId }).limit(1).get();
    return { log: res.data[0] || null };
}

// 菜单页只需要「每道菜做过几次 / 上次谁做的」。
// 之前在客户端拉 200 条完整日志自己算，日志越攒越大；这里在服务端聚合，只回一个小对象。
async function logCookStat(openid, data) {
    const max = Math.min(Math.max(Number(data.limit) || 300, 50), 1000);
    const logs = await core.fetchAll('logs', {
        orderBy: 'createdAt',
        order: 'desc',
        max,
        field: { items: true, chef: true },
    });
    const stat = {};
    logs.forEach((lg) => {
        (lg.items || []).forEach((it) => {
            if (!it.dishId) return;
            const s = stat[it.dishId] || (stat[it.dishId] = { count: 0, lastChef: '' });
            s.count++;
            // 日志按时间倒序，第一次遇到就是最近一次掌勺
            if (!s.lastChef) s.lastChef = lg.chef || '';
        });
    });
    return { stat };
}

async function logByMonth(openid, data) {
    const month = core.normalizeName(data.month); // '2026-11'
    if (!/^\d{4}-\d{2}$/.test(month)) core.fail('INVALID', '月份格式应为 2026-11');
    const start = month + '-01';
    const end = month + '-32'; // 字符串比较上界，自然排除其他月份
    const logs = await core.fetchAll('logs', {
        where: { cookDate: _.gte(start).and(_.lt(end)) },
        orderBy: 'cookDate',
        order: 'asc',
    });
    return { logs };
}

// 做饭总结：按月/按年聚合下厨次数、常做菜、最高分、掌勺分布、分类占比
async function logStats(openid, data) {
    const scope = data.scope === 'year' ? 'year' : 'month';
    const today = core.todayStr();
    let start;
    let end;
    let label;
    if (scope === 'year') {
        const y = /^\d{4}$/.test(core.normalizeName(data.value))
            ? core.normalizeName(data.value)
            : today.slice(0, 4);
        start = y + '-01-01';
        end = String(Number(y) + 1) + '-01-01';
        label = y + ' 年';
    } else {
        const m = /^\d{4}-\d{2}$/.test(core.normalizeName(data.value))
            ? core.normalizeName(data.value)
            : today.slice(0, 7);
        const y = Number(m.slice(0, 4));
        const mo = Number(m.slice(5, 7));
        start = m + '-01';
        end =
            (mo === 12 ? y + 1 : y) +
            '-' +
            String(mo === 12 ? 1 : mo + 1).padStart(2, '0') +
            '-01';
        label = m;
    }
    const [logRes, dishRes, memberRes] = await Promise.all([
        core.fetchAll('logs', {
            where: { cookDate: _.gte(start).and(_.lt(end)) },
            orderBy: 'cookDate',
            order: 'asc',
            max: 5000,
        }),
        core.fetchAll('dishes', { field: { name: true, cover: true, category: true } }),
        db.collection('users').limit(50).get(),
    ]);
    const dishMap = {};
    dishRes.forEach((d) => (dishMap[d._id] = d));
    const nickMap = {};
    memberRes.data.forEach((u) => (nickMap[u.openid] = u.nickname || '家人'));

    const days = new Set();
    const byDish = {};
    const byChef = {};
    const byCat = {};
    let ratingSum = 0;
    let ratingCount = 0;
    let photoCount = 0;

    logRes.forEach((lg) => {
        if (lg.cookDate) days.add(lg.cookDate);
        const chef = nickMap[lg.chef] || '家人';
        byChef[chef] = (byChef[chef] || 0) + 1;
        photoCount += (lg.photos || []).length;
        (lg.items || []).forEach((it) => {
            if (!it.dishId) return;
            const s = byDish[it.dishId] || (byDish[it.dishId] = { count: 0, sum: 0, n: 0, name: '' });
            s.count++;
            if (!s.name && it.name) s.name = it.name; // 快照优先：菜被删了也还叫得出名字
            const r = Number(it.rating) || 0;
            if (r > 0) {
                s.sum += r;
                s.n++;
                ratingSum += r;
                ratingCount++;
            }
            const dish = dishMap[it.dishId];
            const cat = dish ? dish.category : '其他';
            byCat[cat] = (byCat[cat] || 0) + 1;
        });
    });

    const dishRows = Object.keys(byDish).map((id) => {
        const s = byDish[id];
        const d = dishMap[id];
        return {
            dishId: id,
            name: s.name || (d ? d.name : '（已删除的菜）'),
            cover: (d && d.cover) || '',
            category: (d && d.category) || '',
            count: s.count,
            avgRating: s.n ? Math.round((s.sum / s.n) * 10) / 10 : 0,
        };
    });

    return {
        scope,
        label,
        meals: logRes.length,
        cookDays: days.size,
        totalDishes: dishRows.reduce((n, r) => n + r.count, 0),
        uniqueDishes: dishRows.length,
        photoCount,
        avgRating: ratingCount ? Math.round((ratingSum / ratingCount) * 10) / 10 : 0,
        ratedCount: ratingCount,
        topDishes: dishRows.slice().sort((a, b) => b.count - a.count).slice(0, 5),
        topRated: dishRows
            .filter((r) => r.avgRating > 0)
            .sort((a, b) => b.avgRating - a.avgRating || b.count - a.count)
            .slice(0, 3),
        chefs: Object.keys(byChef)
            .map((n) => ({ name: n, count: byChef[n] }))
            .sort((a, b) => b.count - a.count),
        categories: Object.keys(byCat)
            .map((n) => ({ name: n, count: byCat[n] }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 5),
    };
}

module.exports = { logCreate, logList, logByOrder, logCookStat, logByMonth, logStats };
