const api = require('../../services/api');
const { nickMap } = require('../../utils/nickname');

const app = getApp();

Page({
    data: {
        loading: true,
        error: false,
        items: [],
        openCount: 0,
        doneCount: 0,
        name: '',
        submitting: false,
    },

    onLoad() {
        this.load();
    },

    onShow() {
        if (!this.data.loading) this.load(true);
    },

    onPullDownRefresh() {
        this.load().then(() => wx.stopPullDownRefresh());
    },

    async load(silent) {
        const member = await app.ensureMember();
        if (!member) {
            this.setData({ loading: false, error: true });
            return;
        }
        const res = await api.call('want.list', {}, { silent: true });
        if (!res.ok) {
            if (this.data.items.length === 0) this.setData({ loading: false, error: true });
            return;
        }
        this.apply(res.data.items || [], silent);
    },

    apply(items, silent) {
        const nick = nickMap(app.globalData.members || []);
        const list = items
            .map((it) => Object.assign({}, it, { byName: nick[it.addedBy] || '家人' }))
            .sort((a, b) => {
                if (!!a.done !== !!b.done) return a.done ? 1 : -1;
                return (b.addedAt || 0) - (a.addedAt || 0);
            });
        const openCount = list.filter((it) => !it.done).length;
        this.setData({
            loading: false,
            error: false,
            items: list,
            openCount,
            doneCount: list.length - openCount,
        });
    },

    onName(e) {
        this.setData({ name: e.detail.value });
    },

    async add() {
        const name = (this.data.name || '').trim();
        if (!name || this.data.submitting) return;
        this.setData({ submitting: true });
        const res = await api.call('want.add', { name });
        this.setData({ submitting: false });
        if (res.ok) {
            this.setData({ name: '' });
            this.apply(res.data.items || []);
            if (res.data.duplicate) {
                wx.showToast({ title: '这道已经在清单里了', icon: 'none' });
            }
        }
    },

    async toggle(e) {
        const i = Number(e.currentTarget.dataset.i);
        const it = this.data.items[i];
        if (!it) return;
        const res = await api.call('want.setDone', { id: it.id, done: !it.done });
        if (res.ok) this.apply(res.data.items || []);
    },

    async remove(e) {
        const i = Number(e.currentTarget.dataset.i);
        const it = this.data.items[i];
        if (!it) return;
        const res = await api.call('want.remove', { id: it.id });
        if (res.ok) this.apply(res.data.items || []);
    },

    clearDone() {
        if (!this.data.doneCount) return;
        wx.showModal({
            title: '清掉已吃',
            content: '把已经吃过的 ' + this.data.doneCount + ' 道从清单里拿掉？',
            confirmText: '清掉',
            success: async (r) => {
                if (!r.confirm) return;
                const res = await api.call('want.clearDone', {});
                if (res.ok) this.apply(res.data.items || []);
            },
        });
    },

    // 想吃的直接丢进菜篮；没有对应菜谱的（手动写的）只能删掉
    async toCart(e) {
        const i = Number(e.currentTarget.dataset.i);
        const it = this.data.items[i];
        if (!it || !it.dishId) return;
        const res = await api.call('cart.add', { dishId: it.dishId, name: it.name, count: 1 });
        if (res.ok) wx.showToast({ title: '已加进菜篮', icon: 'success', duration: 900 });
    },

    goMenu() {
        wx.switchTab({ url: '/pages/menu/menu' });
    },
});
