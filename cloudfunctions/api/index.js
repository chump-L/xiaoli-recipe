/**
 * 小李的食谱 — 唯一数据入口云函数
 *
 * 约定：
 * - 所有集合权限「所有用户不可读写」，读写全部收敛到本函数
 * - 调用者身份由微信侧下发的 openid 识别，客户端不可伪造
 * - 入参：{ action: '模块.方法', data: {...} }
 * - 出参：{ ok: true, data } 或 { ok: false, code, message, data? }
 *
 * 业务实现按模块拆在 handlers/ 下，这里只做「鉴权 + 路由 + 错误兜底」。
 */
const core = require('./core');
const user = require('./handlers/user');
const category = require('./handlers/category');
const dish = require('./handlers/dish');
const cart = require('./handlers/cart');
const order = require('./handlers/order');
const shopping = require('./handlers/shopping');
const log = require('./handlers/log');
const backup = require('./handlers/backup');
const home = require('./handlers/home');
const want = require('./handlers/want');

// 只有身份握手可以未加入时调用，其余操作一律要求是本菜谱成员
const PUBLIC_ACTIONS = new Set(['user.ensure', 'user.join']);

const routes = {
    'user.ensure': user.userEnsure,
    'user.join': user.userJoin,
    'user.updateNickname': user.userUpdateNickname,
    'user.invite': user.userInvite,
    'home.bundle': home.homeBundle,
    'want.list': want.wantList,
    'want.add': want.wantAdd,
    'want.setDone': want.wantSetDone,
    'want.remove': want.wantRemove,
    'want.clearDone': want.wantClearDone,
    'category.list': category.categoryList,
    'category.create': category.categoryCreate,
    'category.delete': category.categoryDelete,
    'dish.list': dish.dishList,
    'dish.brief': dish.dishBrief,
    'dish.detail': dish.dishDetail,
    'dish.ocr': dish.dishOcr,
    'dish.parseText': dish.dishParseText,
    'dish.create': dish.dishCreate,
    'dish.update': dish.dishUpdate,
    'dish.delete': dish.dishDelete,
    'dish.random': dish.dishRandom,
    'cart.get': cart.cartGet,
    'cart.add': cart.cartAdd,
    'cart.setCount': cart.cartSetCount,
    'cart.setMany': cart.cartSetMany,
    'cart.clear': cart.cartClear,
    'order.create': order.orderCreate,
    'order.light': order.orderLight,
    'order.list': order.orderList,
    'order.detail': order.orderDetail,
    'order.addItems': order.orderAddItems,
    'order.update': order.orderUpdate,
    'order.cancel': order.orderCancel,
    'order.close': order.orderClose,
    'order.reorder': order.orderReorder,
    'shopping.get': shopping.shoppingGet,
    'shopping.setCheck': shopping.shoppingSetCheck,
    'shopping.add': shopping.shoppingAdd,
    'shopping.remove': shopping.shoppingRemove,
    'shopping.clearChecked': shopping.shoppingClearChecked,
    'shopping.rebuild': shopping.shoppingRebuild,
    'shopping.setPantry': shopping.shoppingSetPantry,
    'log.create': log.logCreate,
    'log.list': log.logList,
    'log.byOrder': log.logByOrder,
    'log.cookStat': log.logCookStat,
    'log.byMonth': log.logByMonth,
    'log.stats': log.logStats,
    'backup.export': backup.backupExport,
    'backup.import': backup.backupImport,
    'backup.auto': backup.backupAuto,
    'backup.list': backup.backupList,
};

function errPayload(e, action) {
    const code = (e && e.code) || 'SERVER_ERROR';
    const message = (e && e.message) || String(e && e.errMsg ? e.errMsg : e);
    console.error('[api]', action, code, message, e);
    return { ok: false, code, message };
}

exports.main = async (event) => {
    // 定时触发（config.json 里的 dailyBackup）：每天凌晨自动备份一次
    // 云开发下发的是 { Type: 'Timer', TriggerName }，控制台手动测试通常只给 TriggerName，两种都认
    if (event && (event.Type === 'Timer' || event.TriggerName)) {
        try {
            await core.ensureBase();
            const data = await backup.backupAuto();
            return { ok: true, data };
        } catch (e) {
            return errPayload(e, 'timer.backup');
        }
    }

    const { OPENID } = core.cloud.getWXContext();
    const action = event && event.action;
    const data = (event && event.data) || {};
    try {
        if (!action || !routes[action]) {
            return { ok: false, code: 'BAD_ACTION', message: '未知操作：' + action };
        }
        await core.ensureBase();
        if (!PUBLIC_ACTIONS.has(action)) {
            const member = await core.findMember(OPENID);
            if (!member) {
                return {
                    ok: false,
                    code: 'NOT_MEMBER',
                    message: '你还不是这本菜谱的成员，请在「我的」页输入邀请码',
                };
            }
        }
        const result = await routes[action](OPENID, data);
        if (result && result.ok === false) return result; // 如 CONFLICT
        return { ok: true, data: result || {} };
    } catch (e) {
        return errPayload(e, action);
    }
};
