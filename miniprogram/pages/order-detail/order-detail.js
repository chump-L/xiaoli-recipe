const api = require('../../services/api');
const util = require('../../utils/util');
const { nickMap } = require('../../utils/nickname');

const app = getApp();

Page({
    data: {
        loading: true,
        order: null,
        dishes: [], // 本单菜品 {dishId, name, count}
        allDishes: [],
        isActive: false,
        adding: false,
        orderedByName: '',
        chefName: '',
        checkedIn: false,
    },

    onLoad(options) {
        this._id = options.id;
    },

    onShow() {
        this.reload();
    },

    async reload() {
        const member = await app.ensureMember();
        if (!member) {
            this.setData({ loading: false });
            return;
        }
        const res = await api.call('order.detail', { _id: this._id });
        if (!res.ok) {
            this.setData({ loading: false });
            return;
        }
        const order = res.data.order;
        // 菜名快照优先；全量菜谱留给「加菜」面板，打开时再拉
        const items = order.items || [];
        const map = {};
        if (items.some((it) => !it.name)) {
            const dishRes = await api.call('dish.brief', {});
            if (dishRes.ok) dishRes.data.dishes.forEach((d) => (map[d._id] = d.name));
        }
        const nick = nickMap(app.globalData.members || []);
        // 已开饭的单要知道有没有打过卡，按钮才能给对文案
        let checkedIn = false;
        if (order.status !== '进行中') {
            const logRes = await api.call('log.byOrder', { orderId: this._id }, { silent: true });
            checkedIn = !!(logRes.ok && logRes.data.log);
        }
        this.setData({
            loading: false,
            order,
            dishes: items.map((it) => ({
                dishId: it.dishId,
                name: it.name || map[it.dishId] || '（已删除的菜）',
                count: it.count,
            })),
            isActive: order.status === '进行中',
            orderedByName: nick[order.orderedBy] || '家人',
            chefName: nick[order.chef] || '家人',
            checkedIn,
        });
    },

    async toggleAdd() {
        const adding = !this.data.adding;
        this.setData({ adding });
        if (adding && this.data.allDishes.length === 0) {
            const res = await api.call('dish.brief', {});
            if (res.ok) this.setData({ allDishes: res.data.dishes });
        }
    },

    // 把这张点菜单直接发到微信里，家人点开就能看（不用截图）
    onShareAppMessage() {
        const o = this.data.order;
        if (!o) return { title: '今天吃什么？', path: '/pages/menu/menu' };
        const names = (this.data.dishes || []).map((d) => d.name);
        const brief = names.slice(0, 3).join('、') + (names.length > 3 ? ' 等' : '');
        return {
            title: `${o.mealDate} ${o.mealType}：${brief || '点菜单'}（${names.length} 道）`,
            path: '/pages/order-detail/order-detail?id=' + o._id,
        };
    },

    async addDish(e) {
        const dishId = e.currentTarget.dataset.id;
        const hit = (this.data.allDishes || []).find((d) => d._id === dishId);
        const res = await api.call('order.addItems', {
            orderId: this._id,
            items: [{ dishId, name: hit ? hit.name : '', count: 1 }],
        });
        if (res.ok) {
            wx.showToast({ title: '已加进这单', icon: 'success', duration: 800 });
            this.reload();
        }
    },

    addOne(e) {
        this.addDish(e);
    },

    // 改一改：换顿 / 改备注 / 换掌勺
    showEdit() {
        const o = this.data.order;
        const members = (app.globalData.members || []).map((m) => ({
            openid: m.openid,
            label: m.nickname || '家人',
        }));
        if (members.length === 0) {
            members.push({ openid: o.chef, label: '现在的掌勺' });
        }
        const that = this;
        wx.showActionSheet({
            itemList: ['换哪天 / 哪顿', '改备注', '换掌勺'],
            success(r) {
                if (r.tapIndex === 0) that.editMeal(o);
                else if (r.tapIndex === 1) that.editNote(o);
                else if (r.tapIndex === 2) that.editChef(o, members);
            },
        });
    },

    editMeal(o) {
        const that = this;
        wx.showActionSheet({
            itemList: ['今天', '明天', '后天'],
            success(r) {
                const date = util.todayStr(r.tapIndex);
                api.call('order.update', { orderId: that._id, data: { mealDate: date } }).then(
                    (res) => {
                        if (res.ok) that.reload();
                    }
                );
            },
        });
    },

    editNote(o) {
        const that = this;
        wx.showModal({
            title: '改备注',
            editable: true,
            placeholderText: o.note || '口味要求，如：少辣',
            success(r) {
                if (!r.confirm) return;
                api.call('order.update', {
                    orderId: that._id,
                    data: { note: r.content || '' },
                }).then((res) => {
                    if (res.ok) that.reload();
                });
            },
        });
    },

    editChef(o, members) {
        const that = this;
        wx.showActionSheet({
            itemList: members.map((m) => m.label),
            success(r) {
                api.call('order.update', {
                    orderId: that._id,
                    data: { chef: members[r.tapIndex].openid },
                }).then((res) => {
                    if (res.ok) that.reload();
                });
            },
        });
    },

    cancelOrder() {
        wx.showModal({
            title: '撤单',
            content: '这单撤掉后编号不占号，确定吗？',
            confirmText: '撤单',
            confirmColor: '#d93025',
            success: async (r) => {
                if (!r.confirm) return;
                const res = await api.call('order.cancel', { orderId: this._id });
                if (res.ok) {
                    wx.showToast({ title: '已撤单', icon: 'success' });
                    setTimeout(() => wx.navigateBack(), 600);
                }
            },
        });
    },

    // 开始做：带整单菜品进入做菜模式
    startCook() {
        const items = this.data.dishes.map((d) => d.dishId).join(',');
        wx.navigateTo({
            url: '/pages/cook/cook?orderId=' + this._id + '&dishes=' + items,
        });
    },

    // 开饭：先把单关掉（买菜清单立刻停止带这单的料），再进打卡页
    closeOrder() {
        const that = this;
        wx.showModal({
            title: '开饭啦',
            content: '确认这单做好开饭？可以顺手拍照打分。',
            confirmText: '开饭',
            success: async (r) => {
                if (!r.confirm) return;
                wx.showLoading({ title: '开饭中', mask: true });
                const res = await api.call('order.close', { orderId: that._id });
                wx.hideLoading();
                if (!res.ok) return;
                wx.navigateTo({
                    url: '/pages/checkin/checkin?orderId=' + that._id,
                });
            },
        });
    },

    goCheckin() {
        wx.navigateTo({ url: '/pages/checkin/checkin?orderId=' + this._id });
    },
});
