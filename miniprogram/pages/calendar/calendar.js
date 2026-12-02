const api = require('../../services/api');
const cache = require('../../utils/cache');
const util = require('../../utils/util');
const { nickMap } = require('../../utils/nickname');

const app = getApp();

Page({
    data: {
        month: '',
        logs: [],
        loading: true,
    },

    onLoad() {
        const cached = cache.getCache('calendar', null);
        if (cached && cached.month) this.applyMonth(cached);
        const month = util.todayStr().slice(0, 7);
        this.setData({ month });
        this.load(month);
    },

    onShow() {
        this.load(this.data.month, true);
    },

    onMonth(e) {
        const month = e.detail.value;
        this.setData({ month });
        this.load(month);
    },

    goStats() {
        wx.navigateTo({ url: '/pages/stats/stats' });
    },

    async load(month, silent) {
        const member = await app.ensureMember();
        if (!member) {
            this.setData({ loading: false });
            return;
        }
        const res = await api.call('log.byMonth', { month });
        if (!res.ok) {
            this.setData({ loading: false });
            return;
        }
        const nick = nickMap(app.globalData.members || []);
        // 日志里带菜名快照；只有老记录缺名字时才补一次菜谱列表
        const map = {};
        const needMap = res.data.logs.some((lg) =>
            (lg.items || []).some((it) => !it.name && it.dishId)
        );
        if (needMap) {
            const dishRes = await api.call('dish.brief', {});
            if (dishRes.ok) dishRes.data.dishes.forEach((d) => (map[d._id] = d.name));
        }
        const logs = res.data.logs.map((lg) => ({
            _id: lg._id,
            cookDate: lg.cookDate,
            chefName: nick[lg.chef] || '家人',
            note: lg.note || '',
            photos: lg.photos || [],
            orderSeq: lg.orderSeq ? lg.orderSeq : '',
            rows: (lg.items || []).map((it) => ({
                name: it.name || map[it.dishId] || '（已删除的菜）',
                stars: '★'.repeat(it.rating || 0) || '未评分',
                note: it.note || '',
            })),
        }));
        const data = { month, logs, loading: false };
        cache.setCache('calendar', { month, logs, loading: false });
        this.applyMonth(data);
    },

    applyMonth(data) {
        this.setData({ month: data.month, logs: data.logs, loading: false });
    },
});
