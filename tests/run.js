/**
 * 云函数回归测试（内存 mock，不需要部署）
 * 运行：NODE_PATH=tests/mock node tests/run.js
 */
const sdk = require('wx-server-sdk');
const api = require('../cloudfunctions/api');
const { parseAmount } = require('../cloudfunctions/api/amount');

let passed = 0;
const failed = [];

function ok(cond, name, extra) {
    if (cond) {
        passed++;
    } else {
        failed.push(name + (extra ? ' → ' + JSON.stringify(extra) : ''));
    }
}

function eq(actual, expected, name) {
    ok(JSON.stringify(actual) === JSON.stringify(expected), name, { actual, expected });
}

async function call(openid, action, data) {
    sdk.__setOpenid(openid);
    return api.main({ action, data: data || {} });
}

async function main() {
    sdk.__reset();

    // ================= 1. 用量解析 =================
    eq(parseAmount('300g'), { value: 300, unit: '克' }, '300g → 300 克');
    eq(parseAmount('2个'), { value: 2, unit: '个' }, '2个 → 2 个');
    eq(parseAmount('半个'), { value: 0.5, unit: '个' }, '半个 → 0.5 个');
    eq(parseAmount('1/2勺'), { value: 0.5, unit: '勺' }, '1/2勺 → 0.5 勺');
    eq(parseAmount('一条'), { value: 1, unit: '条' }, '一条 → 1 条');
    eq(parseAmount('适量'), null, '适量 → null');
    eq(parseAmount('1条约500g'), null, '含糊值不算数');
    eq(parseAmount('十几根'), null, '「十几」不算数');
    eq(parseAmount('500ml'), { value: 500, unit: '毫升' }, '500ml → 毫升');

    // ================= 2. 成员与邀请码 =================
    let r = await call('A', 'user.ensure');
    ok(r.ok && r.data.members.length === 1, 'A 首次进入自动成为成员');
    r = await call('B', 'user.ensure');
    ok(r.ok && r.data.members.length === 2, 'B 成为第二位成员');
    r = await call('C', 'user.ensure');
    ok(!r.ok && r.code === 'NEED_INVITE', '第三个人需要邀请码');

    r = await call('C', 'dish.list');
    ok(!r.ok && r.code === 'NOT_MEMBER', '非成员不能读菜谱');

    r = await call('C', 'user.join', { code: '000000' });
    ok(!r.ok && r.code === 'INVALID', '错的邀请码进不来');

    const inviteCode = sdk.__store.meta.find((m) => m._id === 'invite').code;
    r = await call('C', 'user.join', { code: inviteCode });
    ok(r.ok && r.data.joined === true, '对的邀请码能加入');
    r = await call('C', 'dish.list');
    ok(r.ok, '加入后可以正常读写');

    // ensureBase 只初始化一次：分类不会越用越多
    const catsBefore = (await call('A', 'category.list')).data.categories.length;
    await call('A', 'dish.list');
    const catsAfter = (await call('A', 'category.list')).data.categories.length;
    eq(catsAfter, catsBefore, '初始化标记生效，分类不重复种');

    // ================= 3. 菜谱轻量列表 =================
    const d1 = await call('A', 'dish.create', {
        name: '土豆烧鸡',
        category: '荤菜',
        ingredients: {
            main: [
                { name: '土豆', amount: '300g' },
                { name: '鸡腿', amount: '2个' },
            ],
            aux: [],
            sauce: [{ name: '生抽', amount: '2勺' }],
        },
        steps: [{ text: '切块', minutes: 0 }],
    });
    const dish1 = d1.data._id;
    const d2 = await call('A', 'dish.create', {
        name: '青椒土豆丝',
        category: '素菜',
        ingredients: {
            main: [
                { name: '土豆', amount: '200g' },
                { name: '青椒', amount: '2个' },
            ],
            aux: [],
            sauce: [],
        },
        steps: [{ text: '切丝', minutes: 0 }],
    });
    const dish2 = d2.data._id;

    r = await call('A', 'dish.brief');
    const brief = r.data.dishes.find((x) => x._id === dish1);
    ok(brief && brief.steps === undefined, '轻量列表不带步骤');
    ok(brief && brief.ingNames.indexOf('土豆') >= 0, '轻量列表带原料名，搜索能用');
    ok(brief && brief.ingCount === 3, '轻量列表带原料数量');
    r = await call('A', 'dish.list');
    ok(r.data.dishes.find((x) => x._id === dish1).steps.length === 1, '全量列表仍带步骤');

    r = await call('A', 'dish.update', { _id: dish1, data: { name: '土豆烧鸡' }, expectedUpdatedAt: 1 });
    ok(!r.ok && r.code === 'CONFLICT', '并发修改能检测到');

    // ================= 4. 点菜单 + 带单位用量合并 =================
    const o1 = await call('A', 'order.create', {
        items: [
            { dishId: dish1, count: 1 },
            { dishId: dish2, count: 1 },
        ],
        chef: 'A',
    });
    const order1 = o1.data._id;
    const od0 = await call('A', 'order.detail', { _id: order1 });
    ok(od0.data.order.items.every((it) => !!it.name), '下单时把菜名快照写进订单');
    r = await call('A', 'shopping.get');
    let potato = r.data.items.find((it) => it.name === '土豆' && it.unit === '克');
    ok(potato && potato.amount === 500, '300g + 200g 合并成 500g', potato);
    let chicken = r.data.items.find((it) => it.name === '鸡腿');
    ok(chicken && chicken.amount === 2 && chicken.unit === '个', '2个 单独成行');

    // 份数翻倍也翻倍用量
    const d3 = await call('A', 'dish.create', {
        name: '薯条',
        category: '早餐',
        ingredients: { main: [{ name: '土豆', amount: '1个' }], aux: [], sauce: [] },
        steps: [{ text: '炸', minutes: 0 }],
    });
    await call('A', 'order.addItems', { orderId: order1, items: [{ dishId: d3.data._id, count: 2 }] });
    r = await call('A', 'shopping.get');
    const potatoGe = r.data.items.find((it) => it.name === '土豆' && it.unit === '个');
    ok(potatoGe && potatoGe.amount === 2, '同名单量词不同不硬并（1个×2 单独成行）', potatoGe);

    // ================= 5. 打卡：一单只能一次 + 自动关单 + 编号 =================
    r = await call('A', 'order.close', { orderId: order1 });
    ok(r.ok && r.data.closed === true, '开饭关单成功');
    r = await call('A', 'order.close', { orderId: order1 });
    ok(r.ok && r.data.alreadyClosed === true, '重复关单不报错（幂等）');

    const o2 = await call('A', 'order.create', { items: [{ dishId: dish1, count: 1 }], chef: 'A' });
    const order2 = o2.data._id;
    r = await call('A', 'log.create', {
        orderId: order2,
        items: [{ dishId: dish1, rating: 5, note: '好吃' }],
        photos: ['cloud://mock/log1.jpg'],
        note: '整桌好评',
        chef: 'A',
    });
    ok(r.ok && r.data.orderSeq === o2.data.seq, '打卡带上点菜单编号');
    let od = await call('A', 'order.detail', { _id: order2 });
    eq(od.data.order.status, '已开饭', '打卡即开饭，不依赖前端补关单');

    r = await call('A', 'log.create', {
        orderId: order2,
        items: [{ dishId: dish1, rating: 4 }],
        chef: 'B',
    });
    ok(!r.ok && r.code === 'DUP', '同一单不能打两次卡');

    r = await call('A', 'log.byOrder', { orderId: order2 });
    ok(r.ok && !!r.data.log, '打卡页能查到已打卡状态');

    r = await call('A', 'log.list', { limit: 10 });
    ok(r.data.logs.length === 1, '日志只有一条，统计不会翻倍');
    eq(r.data.logs[0].note, '整桌好评', '整顿心得落库');
    ok(r.data.logs[0].items[0].name === '土豆烧鸡', '日志带菜名快照，删菜后历史还认得');

    // ================= 6. 手动加清单去重 =================
    r = await call('A', 'shopping.add', { name: '鸡蛋', amount: '2个' });
    ok(r.ok && r.data.duplicate === false, '第一次加鸡蛋');
    r = await call('A', 'shopping.add', { name: '鸡蛋', amount: '1个' });
    ok(r.ok && r.data.duplicate === true, '第二次加同名不再新建行');
    r = await call('A', 'shopping.get');
    const eggs = r.data.items.filter((it) => it.name === '鸡蛋');
    ok(eggs.length === 1 && eggs[0].amount === 3, '鸡蛋合并成 3 个', eggs);
    await call('A', 'shopping.add', { name: '洗洁精' });

    // ================= 7. 清掉已买不会立刻回来 =================
    const o3 = await call('A', 'order.create', { items: [{ dishId: dish2, count: 1 }] });
    r = await call('A', 'shopping.get');
    const qingjiao = r.data.items.find((it) => it.name === '青椒');
    ok(!!qingjiao, '新单的青椒进了清单');
    ok(r.data.items.some((it) => it.name === '洗洁精'), '重算清单不会清掉手动添加的条目');
    await call('A', 'shopping.setCheck', { id: qingjiao.id, name: '青椒', checked: true });
    r = await call('A', 'shopping.clearChecked');
    ok(r.ok && r.data.removed >= 1, '清掉已买');
    r = await call('A', 'shopping.rebuild');
    ok(!r.data.items.some((it) => it.name === '青椒' && it.unit === '个'), '点菜单没变，青椒不会回来');
    // 点菜单变了（同菜加一份）→ 抑制失效，重新提醒
    await call('A', 'order.addItems', { orderId: o3.data._id, items: [{ dishId: dish2, count: 1 }] });
    r = await call('A', 'shopping.get');
    ok(r.data.items.some((it) => it.name === '青椒'), '点菜单变了会重新提醒买');

    // ================= 8. 删菜谱不误删共用图 =================
    const shared = 'cloud://mock/dishes/shared.jpg';
    const d4 = await call('A', 'dish.create', { name: '共用图一', cover: shared, steps: [{ text: 'a' }] });
    const d5 = await call('A', 'dish.create', { name: '共用图二', cover: shared, steps: [{ text: 'b' }] });
    await call('A', 'dish.delete', { _id: d4.data._id });
    ok(sdk.__deletedFiles.indexOf(shared) < 0, '还有别的菜在用的图不删');
    await call('A', 'dish.delete', { _id: d5.data._id });
    ok(sdk.__deletedFiles.indexOf(shared) >= 0, '最后一个引用删掉后才清图');

    // ================= 9. 分类在用不能删 =================
    r = await call('A', 'category.create', { name: '测试类' });
    const catId = r.data.categories.find((c) => c.name === '测试类')._id;
    const d6 = await call('A', 'dish.create', {
        name: '测试菜',
        category: '测试类',
        ingredients: { main: [{ name: '盐', amount: '1勺' }], aux: [], sauce: [] },
        steps: [{ text: 'x' }],
    });
    r = await call('A', 'category.delete', { _id: catId });
    ok(!r.ok && r.code === 'IN_USE', '分类下还有菜时不能删');
    await call('A', 'dish.update', { _id: d6.data._id, data: { name: '测试菜', category: '素菜' } });
    r = await call('A', 'category.delete', { _id: catId });
    ok(r.ok, '菜改走之后能删分类');

    // ================= 10. 订单轻量列表 =================
    r = await call('A', 'order.light', { limit: 2 });
    ok(r.ok && typeof r.data.version === 'string' && r.data.version.length > 0, 'order.light 带指纹');
    ok(r.data.orders.filter((o) => o.status === '进行中').length >= 1, '进行中的单永远都在');
    ok(r.data.orders.length >= 1 && r.data.hasMore === true, '历史单只取最近 N 条');
    const v20 = (await call('A', 'order.light', { limit: 20 })).data.version;
    const v60 = (await call('A', 'order.light', { limit: 60 })).data.version;
    eq(v20, v60, '指纹与 limit 无关，轮询不会每轮都误判有更新');

    // ================= 11. 自动备份 =================
    r = await call('A', 'backup.auto');
    ok(r.ok && r.data.kept === 1, '自动备份写入云端');
    ok(sdk.__uploaded.length === 1, '备份文件真的上传了');
    r = await call('A', 'backup.list');
    ok(r.data.list.length === 1, '备份列表可读');

    // ================= 11.5 菜单首页一次拿齐 =================
    r = await call('A', 'home.bundle');
    ok(
        r.ok && Array.isArray(r.data.categories) && Array.isArray(r.data.dishes) && Array.isArray(r.data.cart),
        'home.bundle 一次返回分类/菜谱/菜篮'
    );
    ok(Array.isArray(r.data.wants), 'home.bundle 带想吃清单');

    // ================= 12. 购物车批量写 =================
    r = await call('A', 'cart.setMany', {
        items: [
            { dishId: dish1, count: 2 },
            { dishId: dish2, count: 0 },
        ],
    });
    ok(r.ok && r.data.items.length === 1 && r.data.items[0].count === 2, '一次写完份数，0 表示移出');
    r = await call('A', 'cart.clear');
    ok(r.ok && r.data.items.length === 0, '清空菜篮');

    // ================= 12.5 想吃清单 =================
    r = await call('A', 'want.add', { name: '火锅', dishId: dish1 });
    ok(r.ok && r.data.items.length === 1, '想吃清单能记一道');
    r = await call('A', 'want.add', { name: '火锅' });
    ok(r.ok && r.data.duplicate === true && r.data.items.length === 1, '同名还没吃的不重复记');
    r = await call('B', 'want.list');
    ok(r.data.items.length === 1 && r.data.items[0].addedBy === 'A', '两个人共享同一份想吃清单');
    r = await call('B', 'want.add', { name: '烧烤' });
    ok(r.data.items.length === 2, '另一个人也能往里加');
    const hotpot = r.data.items.find((it) => it.name === '火锅');
    r = await call('A', 'want.setDone', { id: hotpot.id, done: true });
    ok(r.data.items.find((it) => it.id === hotpot.id).done === true, '划掉已经吃过的');
    r = await call('A', 'want.clearDone');
    ok(r.data.items.length === 1 && r.data.items[0].name === '烧烤', '一键清掉已吃');
    r = await call('A', 'want.remove', { id: r.data.items[0].id });
    ok(r.data.items.length === 0, '删掉不想要了');

    // ================= 12.6 撤单不占号 =================
    const before = await call('A', 'order.create', { items: [{ dishId: dish1, count: 1 }] });
    await call('A', 'order.cancel', { orderId: before.data._id });
    const again = await call('A', 'order.create', { items: [{ dishId: dish1, count: 1 }] });
    eq(again.data.seq, before.data.seq, '撤单不占号，下一单补回同一个编号');
    await call('A', 'order.cancel', { orderId: again.data._id });

    // ================= 13. 其余接口冒烟 =================
    r = await call('A', 'log.stats', { scope: 'month' });
    ok(r.ok && r.data.meals === 1 && r.data.cookDays === 1, '月度总结能算出来');
    ok(r.ok && r.data.topDishes.length >= 1, '常做菜有数据');

    r = await call('A', 'log.cookStat', {});
    ok(r.ok && r.data.stat[dish1] && r.data.stat[dish1].count === 1, '做菜次数由服务端聚合');
    ok(r.data.stat[dish1].lastChef === 'A', '上次谁做的取最近一次');

    r = await call('A', 'dish.random', { days: 0 });
    ok(r.ok && r.data.dish && r.data.dish._id, '随机选菜可用');

    r = await call('A', 'shopping.setPantry', { name: '盐', pantry: true });
    ok(r.ok && r.data.pantry.indexOf('盐') >= 0, '「家里有」记下了');
    r = await call('A', 'shopping.setPantry', { name: '盐', pantry: false });
    ok(r.ok && r.data.pantry.indexOf('盐') < 0, '「家里有」能取消');

    r = await call('A', 'cart.add', { dishId: dish1, count: 1 });
    ok(r.ok && r.data.items.length === 1, '加菜进菜篮');

    r = await call('A', 'order.update', { orderId: order2, data: { mealType: '午餐' } });
    ok(!r.ok && r.code === 'INVALID', '已开饭的单不能改');

    r = await call('A', 'backup.export');
    ok(r.ok && Array.isArray(r.data.dishes) && Array.isArray(r.data.logs), '导出备份结构完整');

    r = await call('A', 'log.byMonth', { month: 'abc' });
    ok(!r.ok && r.code === 'INVALID', '月份格式校验');

    // ================= 汇总 =================
    console.log('\n通过 ' + passed + ' 项');
    if (failed.length > 0) {
        console.log('失败 ' + failed.length + ' 项：');
        failed.forEach((f) => console.log('  ✗ ' + f));
        process.exitCode = 1;
    } else {
        console.log('全部通过 ✓');
    }
}

main().catch((e) => {
    console.error('测试崩溃：', e);
    process.exitCode = 1;
});
