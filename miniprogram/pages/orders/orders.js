const api = require('../../services/api');
const cache = require('../../utils/cache');
const util = require('../../utils/util');
const { nickMap } = require('../../utils/nickname');
const { createPoller } = require('../../utils/poller');

const app = getApp();
const PAGE_LIMIT = 60;

Page({
    data: {
        loading: true,
        error: false,
        activeOrders: [],
        closedOrders: [],
        hasMore: false,
        syncHint: '',
    },

    onLoad() {
        const cached = cache.getCache('orders', null);
        if (cached) this.applyData(cached, true);
        this.refresh();
        // 家人下单/开饭/撤单，20 秒内这边能收到（只比一个轻量指纹）
        this._poller = createPoller(() => this.syncPull(), 20000);
    },

    onShow() {
        if (!this.data.loading) this.refresh(true);
        if (this._poller) this._poller.start();
    },

    onHide() {
        if (this._poller) this._poller.stop();
    },

    onUnload() {
        if (this._poller) this._poller.stop();
        if (this._hintTimer) clearTimeout(this._hintTimer);
    },

    onPullDownRefresh() {
        this.refresh().then(() => wx.stopPullDownRefresh());
    },

    flashHint(text) {
        if (this._hintTimer) clearTimeout(this._hintTimer);
        this.setData({ syncHint: text });
        this._hintTimer = setTimeout(() => this.setData({ syncHint: '' }), 3500);
    },

    // 轮询：只拉最近 20 条 + 指纹，变了才整页刷新（之前每 20 秒搬 2000 条）
    async syncPull() {
        if (this._syncing) return;
        this._syncing = true;
        try {
            const res = await api.call('order.light', { limit: 20 }, { silent: true });
            if (!res.ok) return;
            if (res.data.version === this._version) return;
            const knownMax = this._maxSeq || 0;
            const incomingMax = (res.data.orders || []).reduce(
                (n, o) => Math.max(n, o.seq || 0),
                0
            );
            this.refresh(true);
            if (incomingMax > knownMax) {
                wx.vibrateShort({ type: 'light' });
                this.flashHint('家人下了新单 #' + incomingMax);
            } else {
                this.flashHint('点菜单有更新');
            }
        } finally {
            this._syncing = false;
        }
    },

    async refresh(silent) {
        if (!silent) {
            this.setData({
                loading: this.data.activeOrders.length + this.data.closedOrders.length === 0,
                error: false,
            });
        }
        const member = await app.ensureMember();
        if (!member) {
            this.setData({ loading: false, error: true });
            return;
        }
        const ordersRes = await api.call('order.light', { limit: PAGE_LIMIT });
        if (!ordersRes.ok) {
            if (!this.data.activeOrders.length && !this.data.closedOrders.length) {
                this.setData({ error: true, loading: false });
            }
            return;
        }
        const orders = ordersRes.data.orders || [];
        // 订单里已经有菜名快照，只有老单缺名字时才补一次菜谱列表
        const map = {};
        const missing = [];
        orders.forEach((o) =>
            (o.items || []).forEach((it) => {
                if (!it.name && it.dishId && missing.indexOf(it.dishId) < 0) missing.push(it.dishId);
            })
        );
        if (missing.length > 0) {
            const dishRes = await api.call('dish.brief', {});
            if (dishRes.ok) dishRes.data.dishes.forEach((d) => (map[d._id] = d.name));
        }
        this._version = ordersRes.data.version;
        this._maxSeq = orders.reduce((n, o) => Math.max(n, o.seq || 0), 0);
        cache.setCache('orders', {
            orders,
            hasMore: !!ordersRes.data.hasMore,
        });
        this.applyData({ orders, hasMore: !!ordersRes.data.hasMore }, false, map);
    },

    applyData(data, fromCache, dishMap) {
        const nick = nickMap(app.globalData.members || []);
        const map = dishMap || cache.getCache('dishNames', {}) || {};
        const decorate = (o) =>
            Object.assign({}, o, {
                dishSummary: (o.items || [])
                    .map((it) => (it.name || map[it.dishId] || '（已删除）') + ' ×' + (it.count || 1))
                    .join('、'),
                orderedByName: nick[o.orderedBy] || '家人',
                chefName: nick[o.chef] || '家人',
                closedLabel: o.closedAt ? util.fmtDate(o.closedAt) : '',
            });
        const orders = (data.orders || []).map(decorate);
        cache.setCache(
            'dishNames',
            Object.assign({}, cache.getCache('dishNames', {}), map)
        );
        this.setData({
            loading: false,
            error: false,
            activeOrders: orders.filter((o) => o.status === '进行中'),
            closedOrders: orders.filter((o) => o.status !== '进行中'),
            hasMore: !!data.hasMore,
        });
    },

    goDetail(e) {
        wx.navigateTo({
            url: '/pages/order-detail/order-detail?id=' + e.currentTarget.dataset.id,
        });
    },

    reorder(e) {
        wx.showLoading({ title: '下单中' });
        api.call('order.reorder', { orderId: e.currentTarget.dataset.id }).then((res) => {
            wx.hideLoading();
            if (res.ok) {
                wx.showToast({ title: '新单 #' + res.data.seq, icon: 'success' });
                this.refresh(true);
            }
        });
    },
});
