/**
 * 数据服务层 — 页面统一从这里调云函数，不直接操作数据库。
 * call() 永不 reject，返回 { ok, data?, code?, message? }
 * 第三个参数 { silent: true } 表示失败不自动 toast（调用方自己弹更具体的提示）
 */
const config = require('../config');

const ERROR_TEXT = {
    BAD_ACTION: '功能不可用，请先部署云函数 api',
    NETWORK: '网络开小差了，请重试',
    NOT_INIT: '请先在 config.js 填写云开发环境 ID',
    SERVER_ERROR: '服务器开小差了，请重试',
    INVALID: '参数不对',
    INVALID_ID: '记录不存在或已删除',
    CONFLICT: '别人刚改过这条记录',
    DUP: '重复了',
    STALE: '清单刚被改过，请刷新',
    IN_USE: '还有内容在用，不能删',
    NOT_MEMBER: '还没加入这本菜谱',
    NEED_INVITE: '需要邀请码才能加入',
};

function toastError(res) {
    const text = (res && res.message) || ERROR_TEXT[res && res.code] || '操作失败，请重试';
    wx.showToast({ title: text, icon: 'none' });
}

function call(action, data, opts) {
    const silent = !!(opts && opts.silent);
    return new Promise((resolve) => {
        if (!config.ENV_ID || config.ENV_ID === 'YOUR_CLOUD_ENV_ID') {
            const res = { ok: false, code: 'NOT_INIT', message: ERROR_TEXT.NOT_INIT };
            if (!silent) wx.showToast({ title: res.message, icon: 'none' });
            resolve(res);
            return;
        }
        wx.cloud.callFunction({
            name: 'api',
            data: { action, data: data || {} },
            success(r) {
                const res = r.result;
                if (!res || res.ok !== true) {
                    console.error('[api]', action, res);
                    if (!silent) toastError(res);
                }
                resolve(res || { ok: false, code: 'SERVER_ERROR' });
            },
            fail(err) {
                console.error('[api:fail]', action, err);
                const errMsg = String((err && err.errMsg) || '');
                const res = {
                    ok: false,
                    code: errMsg.indexOf('-404011') >= 0 || errMsg.indexOf('not exist') >= 0
                        ? 'BAD_ACTION'
                        : 'NETWORK',
                    message:
                        errMsg.indexOf('-404011') >= 0 || errMsg.indexOf('not exist') >= 0
                            ? ERROR_TEXT.BAD_ACTION
                            : ERROR_TEXT.NETWORK,
                };
                if (!silent) toastError(res);
                resolve(res);
            },
        });
    });
}

module.exports = { call, toastError, ERROR_TEXT };
