const api = require('../../services/api');
const util = require('../../utils/util');

const app = getApp();

Page({
    data: {
        scope: 'month', // month | year
        month: '',
        year: '',
        loading: true,
        error: false,
        empty: false,
        stats: null,
    },

    onLoad() {
        const today = util.todayStr();
        this.setData({ month: today.slice(0, 7), year: today.slice(0, 4) });
        this.load();
    },

    onShow() {
        if (!this.data.loading) this.load(true);
    },

    switchScope(e) {
        const scope = e.currentTarget.dataset.scope;
        if (scope === this.data.scope) return;
        this.setData({ scope });
        this.load();
    },

    onMonth(e) {
        this.setData({ month: e.detail.value });
        this.load();
    },

    retry() {
        this.load();
    },

    onYear(e) {
        this.setData({ year: e.detail.value });
        this.load();
    },

    async load(silent) {
        const member = await app.ensureMember();
        if (!member) {
            this.setData({ loading: false, error: true });
            return;
        }
        if (!silent) this.setData({ loading: true, error: false });
        const value = this.data.scope === 'year' ? this.data.year : this.data.month;
        const res = await api.call('log.stats', { scope: this.data.scope, value });
        if (!res.ok) {
            this.setData({ loading: false, error: true });
            return;
        }
        const s = res.data;
        const maxDish = s.topDishes.length ? s.topDishes[0].count : 0;
        s.topDishes = s.topDishes.map((d) =>
            Object.assign({}, d, { pct: maxDish ? Math.max(8, Math.round((d.count / maxDish) * 100)) : 0 })
        );
        const catTotal = s.categories.reduce((n, c) => n + c.count, 0);
        s.categories = s.categories.map((c) =>
            Object.assign({}, c, {
                pct: catTotal ? Math.max(8, Math.round((c.count / catTotal) * 100)) : 0,
            })
        );
        const chefTotal = s.chefs.reduce((n, c) => n + c.count, 0);
        s.chefs = s.chefs.map((c) =>
            Object.assign({}, c, {
                pct: chefTotal ? Math.max(8, Math.round((c.count / chefTotal) * 100)) : 0,
            })
        );
        this.setData({
            loading: false,
            error: false,
            empty: s.meals === 0,
            stats: s,
        });
    },
});
