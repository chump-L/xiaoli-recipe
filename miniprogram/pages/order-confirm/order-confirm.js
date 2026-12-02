const api = require('../../services/api');
const cache = require('../../utils/cache');
const util = require('../../utils/util');
const { nickMap } = require('../../utils/nickname');

const app = getApp();

Page({
    data: {
        loading: true,
        items: [], // { dishId, name, count, fromCart }
        mealDate: '',
        weekLabel: '',
        mealTypes: ['早餐', '午餐', '晚餐'],
        mealType: '晚餐',
        note: '',
        chef: '',
        chefOptions: [],
        orderedByName: '',
        submitting: false,
    },

    onLoad(options) {
        this._fromDishId = options.from === 'dish' ? options.id : '';
        this._removed = {}; // 从菜篮里减掉的菜，flush 时显式置 0
        this._syncTimer = null;
        const today = util.todayStr();
        this.setData({
            mealDate: today,
            weekLabel: util.weekLabel(today),
        });
        this.init();
    },

    onUnload() {
        if (this._syncTimer) clearTimeout(this._syncTimer);
        this.flushCart();
    },

    async init() {
        const member = await app.ensureMember();
        if (!member) {
            this.setData({ loading: false });
            return;
        }
        const user = app.globalData.user;
        const members = app.globalData.members || [];
        const meOpenid = user ? user.openid : '';
        const nick = nickMap(members);
        const chefOptions = members.map((m) => ({
            openid: m.openid,
            label: m.nickname || (m.openid === meOpenid ? '我' : '家人'),
        }));
        this.setData({
            chef: meOpenid,
            chefOptions: chefOptions.length ? chefOptions : [{ openid: meOpenid, label: '我' }],
            orderedByName: nick[meOpenid] || '我',
        });
        if (this._fromDishId) {
            const res = await api.call('dish.detail', { _id: this._fromDishId });
            this.setData({
                loading: false,
                items: res.ok
                    ? [{ dishId: this._fromDishId, name: res.data.dish.name, count: 1, fromCart: false }]
                    : [],
            });
            return;
        }
        const res = await api.call('cart.get', {});
        let items = [];
        if (res.ok) {
            const cart = res.data.items;
            // 菜名跟着菜篮走了，只有老数据（没有 name）才补一次菜谱列表
            const missing = cart.filter((it) => !it.name).map((it) => it.dishId);
            const map = {};
            if (missing.length > 0) {
                const dishRes = await api.call('dish.brief', {});
                if (dishRes.ok) dishRes.data.dishes.forEach((d) => (map[d._id] = d.name));
            }
            items = cart.map((it) => ({
                dishId: it.dishId,
                name: it.name || map[it.dishId] || '（已删除的菜）',
                count: it.count,
                fromCart: true,
            }));
        }
        this.setData({ loading: false, items });
    },

    onDate(e) {
        const v = e.detail.value;
        this.setData({ mealDate: v, weekLabel: util.weekLabel(v) });
    },

    tapMeal(e) {
        this.setData({ mealType: e.currentTarget.dataset.t });
    },

    tapChef(e) {
        this.setData({ chef: e.currentTarget.dataset.o });
    },

    onNote(e) {
        this.setData({ note: e.detail.value });
    },

    inc(e) {
        const i = Number(e.currentTarget.dataset.i);
        const items = this.data.items;
        items[i].count++;
        this.setData({ items });
        this.queueSync();
    },

    dec(e) {
        const i = Number(e.currentTarget.dataset.i);
        const items = this.data.items;
        let removed = null;
        if (items[i].count <= 1) {
            removed = items[i]; // 减到 0 = 从菜篮移除
            items.splice(i, 1);
        } else {
            items[i].count--;
        }
        this.setData({ items });
        if (removed && removed.fromCart) this._removed[removed.dishId] = true;
        this.queueSync();
    },

    // 连点 +/- 只在停下 250ms 后发一次请求，份数不会因为响应乱序而错
    queueSync() {
        if (this._syncTimer) clearTimeout(this._syncTimer);
        this._syncTimer = setTimeout(() => this.flushCart(), 250);
    },

    async flushCart() {
        if (this._submitted) return; // 已经下单，别再往菜篮里写回去
        if (this._syncTimer) {
            clearTimeout(this._syncTimer);
            this._syncTimer = null;
        }
        const items = this.data.items
            .filter((it) => it.fromCart)
            .map((it) => ({ dishId: it.dishId, name: it.name, count: it.count }));
        const goneIds = Object.keys(this._removed).filter(
            (id) => !items.some((it) => it.dishId === id)
        );
        const payload = items.concat(goneIds.map((id) => ({ dishId: id, count: 0 })));
        if (payload.length === 0) return;
        this._removed = {};
        const res = await api.call('cart.setMany', { items: payload }, { silent: true });
        if (!res.ok) {
            // 没写成功就把「待删除」记回来，下次 flush 再试
            goneIds.forEach((id) => (this._removed[id] = true));
            wx.showToast({ title: '菜篮没同步上，提交前再试一次', icon: 'none' });
        }
    },

    async submit() {
        if (this.data.submitting) return;
        const d = this.data;
        const payload = {
            mealDate: d.mealDate,
            mealType: d.mealType,
            note: d.note,
            chef: d.chef,
            items: d.items.map((it) => ({ dishId: it.dishId, name: it.name, count: it.count })),
        };
        this.setData({ submitting: true });
        const res = await api.call('order.create', payload);
        this.setData({ submitting: false });
        if (res.ok) {
            this._submitted = true;
            cache.setCache('cart', []);
            wx.showToast({ title: '已下单 · 编号 ' + res.data.seq, icon: 'success' });
            setTimeout(() => {
                wx.switchTab({ url: '/pages/orders/orders' });
            }, 800);
        }
    },
});
