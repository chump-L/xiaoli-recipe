const api = require('../../services/api');
const cache = require('../../utils/cache');
const { nickMap } = require('../../utils/nickname');

const app = getApp();

Page({
    data: {
        loading: true,
        error: false,
        dish: null,
        ingGroups: [],
        creatorName: '',
    },

    onLoad(options) {
        this._id = options.id;
        this.reload();
    },

    // 分享这道菜给家人（右上角「···」里出现）
    onShareAppMessage() {
        const d = this.data.dish;
        if (!d) return { title: '我的菜谱本', path: '/pages/menu/menu' };
        const bits = [d.category, d.difficulty];
        if (d.minutes) bits.push(d.minutes + ' 分钟');
        return {
            title: d.name + ' · ' + bits.join(' · '),
            path: '/pages/dish-detail/dish-detail?id=' + d._id,
            imageUrl: d.cover || '',
        };
    },

    async reload() {
        const member = await app.ensureMember();
        if (!member) {
            this.setData({ error: true, loading: false });
            return;
        }
        const res = await api.call('dish.detail', { _id: this._id });
        if (!res.ok) {
            this.setData({ error: true, loading: false });
            return;
        }
        const dish = res.data.dish;
        const ing = dish.ingredients || {};
        const groups = [
            { key: 'main', label: '主料', rows: ing.main || [] },
            { key: 'aux', label: '辅料', rows: ing.aux || [] },
            { key: 'sauce', label: '调料', rows: ing.sauce || [] },
        ];
        const nick = nickMap(app.globalData.members || []);
        this.setData({
            loading: false,
            error: false,
            dish,
            ingGroups: groups,
            noIngredients: groups.every((g) => g.rows.length === 0),
            creatorName: nick[dish.createdBy] || '家人',
        });
    },

    goEdit() {
        wx.navigateTo({ url: '/pages/dish-edit/dish-edit?id=' + this._id });
    },

    // 详情页直接做：也先走确认点菜单，保持记录完整
    startCook() {
        wx.navigateTo({
            url:
                '/pages/order-confirm/order-confirm?from=dish&id=' +
                this._id,
        });
    },

    remove() {
        wx.showModal({
            title: '删除菜谱',
            content: '「' + this.data.dish.name + '」会从菜谱里删掉，确定吗？',
            confirmText: '删除',
            confirmColor: '#d93025',
            success: async (r) => {
                if (!r.confirm) return;
                const res = await api.call('dish.delete', { _id: this._id });
                if (res.ok) {
                    cache.setCache('dishes_stale', Date.now());
                    wx.showToast({ title: '已删除', icon: 'success' });
                    setTimeout(() => wx.navigateBack(), 600);
                }
            },
        });
    },
});
