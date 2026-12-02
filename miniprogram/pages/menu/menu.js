const api = require('../../services/api');
const cache = require('../../utils/cache');
const { nickMap } = require('../../utils/nickname');
const { createPoller } = require('../../utils/poller');

const app = getApp();
const LOG_TTL = 60000; // 做过多少次/谁做的不必每次 onShow 都拉

Page({
    data: {
        loading: true,
        error: false,
        categories: [],
        dishes: [],
        shownDishes: [],
        activeCat: '',
        activeTag: '',
        allTags: [],
        keyword: '',
        cartCount: 0,
        noDish: false,
        syncHint: '',
        // 想吃清单
        wants: [],
        wantOpenCount: 0,
        wantDoneCount: 0,
    },

    onLoad() {
        const cached = cache.getCache('menu', null);
        if (cached) this.applyData(cached, true);
        this.refresh();
        // 家人往菜篮里加菜，25 秒内这边能看到数字变化
        this._poller = createPoller(() => this.syncCart(), 25000);
    },

    onShow() {
        // 从编辑页/下单返回后刷新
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
        this._hintTimer = setTimeout(() => this.setData({ syncHint: '' }), 3000);
    },

    // 只拉菜篮（很轻），菜品列表由 onShow/下拉刷新负责
    async syncCart() {
        if (this._syncing) return;
        this._syncing = true;
        try {
            const [cartRes, wantRes] = await Promise.all([
                api.call('cart.get', {}),
                api.call('want.list', {}, { silent: true }),
            ]);
            if (wantRes && wantRes.ok) this.applyWants(wantRes.data.items || [], true);
            if (!cartRes.ok) return;
            const count = this.sumCart(cartRes.data.items || []);
            if (count === this.data.cartCount) return;
            const grew = count > this.data.cartCount;
            this.setData({ cartCount: count });
            cache.setCache('cart', cartRes.data.items);
            if (grew) this.flashHint('家人往菜篮里加了菜');
        } finally {
            this._syncing = false;
        }
    },

    async refresh(silent) {
        silent = silent === true; // 按钮直接绑定时会传事件对象，别把它当成 silent
        if (!silent) this.setData({ loading: this.data.dishes.length === 0, error: false });
        const member = await app.ensureMember();
        if (!member) {
            this.setData({ loading: false, error: true });
            return;
        }
        const [bundle, statRes] = await Promise.all([
            api.call('home.bundle', {}),
            // 做菜统计 60 秒内复用；由服务端聚合，不再往客户端搬 200 条日志
            !this._statAt || Date.now() - this._statAt > LOG_TTL
                ? api.call('log.cookStat', {}, { silent: true })
                : Promise.resolve(null),
        ]);
        if (!bundle.ok) {
            if (this.data.dishes.length === 0) this.setData({ error: true, loading: false });
            return;
        }
        let cookStat = this._cookStat || {};
        if (statRes && statRes.ok) {
            cookStat = statRes.data.stat || {};
            this._cookStat = cookStat;
            this._statAt = Date.now();
        }
        const data = {
            categories: bundle.data.categories,
            dishes: bundle.data.dishes,
            cart: bundle.data.cart || [],
            wants: bundle.data.wants || [],
            cookStat,
        };
        cache.setCache('menu', data);
        this.applyData(data, false);
    },

    applyData(data, fromCache) {
        if (fromCache) this._statAt = 0; // 缓存里的统计偏旧，下一次 refresh 重新拉
        const members = app.globalData.members || [];
        const nick = nickMap(members);
        const cookStat = data.cookStat || {};
        const dishes = (data.dishes || []).map((d) => {
            const s = cookStat[d._id];
            return Object.assign({}, d, {
                cookCount: s ? s.count : 0,
                lastChef: s && s.lastChef ? nick[s.lastChef] || '家人' : '',
                // 没有原料的菜进买菜清单会带不出任何材料，标出来让人补
                incomplete: (d.ingCount || 0) === 0,
            });
        });
        // 标签云端聚合：只放常用前 12 个，避免筛选栏太长
        const tagCount = {};
        dishes.forEach((d) =>
            (d.tags || []).forEach((t) => {
                tagCount[t] = (tagCount[t] || 0) + 1;
            })
        );
        const allTags = Object.keys(tagCount)
            .map((name) => ({ name, count: tagCount[name] }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
            .slice(0, 12);
        const stillThere = this.data.activeTag && allTags.some((t) => t.name === this.data.activeTag);
        this.setData({
            loading: false,
            error: false,
            categories: data.categories || [],
            dishes,
            allTags,
            activeTag: stillThere ? this.data.activeTag : '',
            cartCount: this.sumCart(data.cart || []),
            noDish: dishes.length === 0,
        });
        this.applyWants(data.wants || [], false);
        this.filter();
    },

    // 三条件交叠：分类 + 标签 + 关键词（菜名或原料名）
    filter() {
        const cat = this.data.activeCat;
        const tag = this.data.activeTag;
        const kw = (this.data.keyword || '').trim().toLowerCase();
        const shown = this.data.dishes.filter((d) => {
            if (cat && d.category !== cat) return false;
            if (tag && (d.tags || []).indexOf(tag) < 0) return false;
            if (!kw) return true;
            if (String(d.name || '').toLowerCase().indexOf(kw) >= 0) return true;
            return (d.ingNames || []).some((n) => String(n).toLowerCase().indexOf(kw) >= 0);
        });
        this.setData({ shownDishes: shown });
    },

    onSearch(e) {
        this.setData({ keyword: e.detail.value });
        this.filter();
    },

    tapCat(e) {
        this.setData({ activeCat: e.currentTarget.dataset.cat || '' });
        this.filter();
    },

    // 再点一次同一个标签＝取消筛选
    tapTag(e) {
        const tag = e.currentTarget.dataset.tag || '';
        this.setData({ activeTag: tag === this.data.activeTag ? '' : tag });
        this.filter();
    },

    // 想吃清单：没吃的排前面，带上「谁想吃」
    applyWants(items, silent) {
        const nick = nickMap(app.globalData.members || []);
        const wants = (items || [])
            .map((it) => Object.assign({}, it, { byName: nick[it.addedBy] || '家人' }))
            .sort((a, b) => {
                if (!!a.done !== !!b.done) return a.done ? 1 : -1;
                return (b.addedAt || 0) - (a.addedAt || 0);
            });
        const open = wants.filter((w) => !w.done).length;
        const sig = wants.map((w) => w.id + (w.done ? '1' : '0')).join(',');
        const first = this._wantSig === undefined;
        // 没变化就别 setData，轮询时不做无用渲染
        if (silent && !first && sig === this._wantSig) return;
        const grew = !first && open > this.data.wantOpenCount;
        this._wantSig = sig;
        this.setData({
            wants,
            wantOpenCount: open,
            wantDoneCount: wants.length - open,
        });
        if (silent && grew) this.flashHint('家人记了一道想吃的');
    },

    sumCart(items) {
        return (items || []).reduce((n, it) => n + (Number(it.count) || 0), 0);
    },

    openWants() {
        wx.navigateTo({ url: '/pages/wants/wants' });
    },

    // 菜谱卡片上的「想吃」：带上 dishId，之后可以直接加进菜篮
    async wantDish(e) {
        const id = e.currentTarget.dataset.id;
        const dish = this.data.dishes.find((d) => d._id === id);
        if (!dish) return;
        const res = await api.call('want.add', { name: dish.name, dishId: id });
        if (res.ok) {
            this.applyWants(res.data.items || [], false);
            wx.showToast({
                title: res.data.duplicate ? '已经在想吃清单里了' : '记进想吃了',
                icon: 'none',
                duration: 900,
            });
        }
    },

    async addToCart(e) {
        const id = e.currentTarget.dataset.id;
        const dish = this.data.dishes.find((d) => d._id === id);
        // 一次请求就带回最新菜篮，不再多拉一次 cart.get
        const res = await api.call('cart.add', { dishId: id, name: dish ? dish.name : '', count: 1 });
        if (res.ok && res.data) {
            const items = res.data.items || [];
            this.setData({ cartCount: this.sumCart(items) });
            cache.setCache('cart', items);
            wx.showToast({ title: '已加入菜篮', icon: 'success', duration: 800 });
        }
    },

    // 误点加菜后的一键撤回：清空共享菜篮（菜篮是两人共享的，先确认）
    clearCart() {
        wx.showModal({
            title: '清空菜篮',
            content: '菜篮是两人共享的，把里面的菜都拿掉？',
            confirmText: '清空',
            confirmColor: '#e8664c',
            success: async (r) => {
                if (!r.confirm) return;
                const res = await api.call('cart.clear', {});
                if (res.ok) {
                    this.setData({ cartCount: 0 });
                    cache.setCache('cart', []);
                    wx.showToast({ title: '菜篮已清空', icon: 'none', duration: 800 });
                }
            },
        });
    },

    goDish(e) {
        wx.navigateTo({ url: '/pages/dish-detail/dish-detail?id=' + e.currentTarget.dataset.id });
    },

    goNewDish() {
        wx.navigateTo({ url: '/pages/dish-edit/dish-edit' });
    },

    // 随便来一个：排除最近 7 天做过的；有标签筛选时只在标签内选
    async randomPick() {
        const res = await api.call('dish.random', { days: 7, tag: this.data.activeTag || '' });
        if (!res.ok || !res.data.dish) {
            wx.showToast({
                title: this.data.activeTag ? '这个标签下还没有菜' : '菜谱还是空的',
                icon: 'none',
            });
            return;
        }
        const dish = res.data.dish;
        const meta = [dish.difficulty, dish.minutes ? dish.minutes + ' 分钟' : '']
            .filter(Boolean)
            .join('，');
        wx.showModal({
            title: '就吃这个？',
            content: '「' + dish.name + '」（' + meta + '）',
            confirmText: '看做法',
            success(r) {
                if (r.confirm) {
                    wx.navigateTo({ url: '/pages/dish-detail/dish-detail?id=' + dish._id });
                }
            },
        });
    },

    goCart() {
        wx.navigateTo({ url: '/pages/order-confirm/order-confirm' });
    },

    goOrderConfirm() {
        wx.navigateTo({ url: '/pages/order-confirm/order-confirm' });
    },
});
