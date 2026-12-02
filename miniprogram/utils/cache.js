/**
 * 本地缓存兜底：先渲染缓存，再拉云端覆盖（无网可看）。
 */
function getCache(key, fallback) {
    try {
        const v = wx.getStorageSync('cache_' + key);
        return v === '' || v === null || v === undefined ? fallback : v;
    } catch (e) {
        return fallback;
    }
}

function setCache(key, value) {
    try {
        wx.setStorageSync('cache_' + key, value);
    } catch (e) {
        // 存储异常不影响主流程
    }
}

module.exports = { getCache, setCache };
