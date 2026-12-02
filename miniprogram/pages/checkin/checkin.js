const api = require('../../services/api');
const util = require('../../utils/util');

const app = getApp();

Page({
    data: {
        loading: true,
        items: [], // {dishId, name, rating, note}
        photos: [],
        cookDate: '',
        chef: '',
        chefOptions: [],
        note: '',
        submitting: false,
        alreadyLogged: false,
        orderSeq: 0,
    },

    onLoad(options) {
        this._orderId = options.orderId || '';
        this._uploaded = []; // 本次新上传的照片，放弃打卡时要清掉，别留孤儿
        this._submitted = false;
        this.setData({ cookDate: util.todayStr() });
        this.init();
    },

    onUnload() {
        // 没提交就退出：删掉刚上传的成品照
        if (this._submitted) return;
        const files = (this._uploaded || []).filter((f) => f && f.indexOf('cloud://') === 0);
        if (files.length > 0) {
            wx.cloud.deleteFile({ fileList: files, fail: () => {} });
        }
    },

    async init() {
        const member = await app.ensureMember();
        if (!member) {
            this.setData({ loading: false });
            return;
        }
        const me = app.globalData.user;
        const members = app.globalData.members || [];
        const chefOptions = members.map((m) => ({
            openid: m.openid,
            label: m.nickname || '家人',
        }));
        this.setData({
            chef: me ? me.openid : '',
            chefOptions: chefOptions.length ? chefOptions : [{ openid: '', label: '我' }],
        });
        let items = [];
        let alreadyLogged = false;
        let orderSeq = 0;
        if (this._orderId) {
            const [res, logRes] = await Promise.all([
                api.call('order.detail', { _id: this._orderId }),
                api.call('log.byOrder', { orderId: this._orderId }, { silent: true }),
            ]);
            if (logRes.ok && logRes.data.log) alreadyLogged = true;
            if (res.ok) {
                const order = res.data.order;
                orderSeq = order.seq || 0;
                const orderItems = order.items || [];
                // 下单时的菜名快照优先，缺了才补一次菜谱列表
                const map = {};
                if (orderItems.some((it) => !it.name)) {
                    const dishRes = await api.call('dish.brief', {});
                    if (dishRes.ok && dishRes.data && dishRes.data.dishes) {
                        dishRes.data.dishes.forEach((d) => (map[d._id] = d.name));
                    }
                }
                // 同一道菜下了多份 → 合并成一行，只打一次分
                const seen = {};
                orderItems.forEach((it) => {
                    const key = String(it.dishId || it._id || '');
                    if (!key) return;
                    if (seen[key]) {
                        seen[key].count += it.count || 1;
                        return;
                    }
                    const nm = String(it.name || map[key] || '').trim();
                    const row = {
                        dishId: key,
                        name: nm || '未命名菜',
                        count: it.count || 1,
                        rating: 0,
                        note: '',
                    };
                    seen[key] = row;
                    items.push(row);
                });
                if (order.chef) this.setData({ chef: order.chef });
            }
        }
        this.setData({ loading: false, items, alreadyLogged, orderSeq });
    },

    rate(e) {
        if (this.data.alreadyLogged) return;
        const i = Number(e.currentTarget.dataset.i);
        const s = Number(e.currentTarget.dataset.s);
        this.setData({ ['items[' + i + '].rating']: s });
    },

    onItemNote(e) {
        const i = Number(e.currentTarget.dataset.i);
        this.setData({ ['items[' + i + '].note']: e.detail.value });
    },

    onDate(e) {
        this.setData({ cookDate: e.detail.value });
    },

    goOrders() {
        wx.switchTab({ url: '/pages/orders/orders' });
    },

    tapChef(e) {
        this.setData({ chef: e.currentTarget.dataset.o });
    },

    onNote(e) {
        this.setData({ note: e.detail.value });
    },

    addPhoto() {
        wx.chooseMedia({
            count: 9 - this.data.photos.length,
            mediaType: ['image'],
            sizeType: ['compressed'],
            success: async (res) => {
                wx.showLoading({ title: '上传中' });
                const uploaded = [];
                for (const f of res.tempFiles) {
                    // 先压到长边 1280 再传，一张 5MB 的原图不再直传
                    const fileID = await util.uploadImage(f.tempFilePath, 'logs/photos');
                    if (fileID) uploaded.push(fileID);
                }
                wx.hideLoading();
                this._uploaded = (this._uploaded || []).concat(uploaded);
                this.setData({ photos: this.data.photos.concat(uploaded) });
            },
        });
    },

    removePhoto(e) {
        const i = Number(e.currentTarget.dataset.i);
        wx.showActionSheet({
            itemList: ['删除这张'],
            success: () => {
                const photos = this.data.photos.filter((_, idx) => idx !== i);
                const gone = this.data.photos[i];
                if (gone) {
                    this._uploaded = (this._uploaded || []).filter((f) => f !== gone);
                    if (gone.indexOf('cloud://') === 0) {
                        wx.cloud.deleteFile({ fileList: [gone], fail: () => {} });
                    }
                }
                this.setData({ photos });
            },
        });
    },

    async submit() {
        if (this.data.submitting || this.data.alreadyLogged) return;
        const d = this.data;
        if (d.items.every((it) => !it.rating)) {
            wx.showToast({ title: '至少给一道菜打个分吧', icon: 'none' });
            return;
        }
        this.setData({ submitting: true });
        // 服务端会在写入日志的同时把单关掉，不再需要前端补一次 order.close
        const res = await api.call('log.create', {
            orderId: this._orderId,
            items: d.items,
            photos: d.photos,
            note: d.note,
            chef: d.chef,
            cookDate: d.cookDate,
        });
        this.setData({ submitting: false });
        if (res.ok) {
            this._submitted = true;
            wx.showToast({ title: '记上啦 🎉', icon: 'success' });
            setTimeout(() => {
                wx.switchTab({ url: '/pages/orders/orders' });
            }, 800);
        }
    },
});
