const api = require('../../services/api');
const cache = require('../../utils/cache');

const app = getApp();

Page({
    data: {
        nickname: '',
        avatarChar: '?',
        inviteCode: '',
        members: [],
        isMember: false,
        joining: false,
    },

    onShow() {
        this.loadUser();
    },

    async loadUser() {
        const ok = await app.ensureMember();
        this.setData({ isMember: ok });
        if (!ok) return;
        const res = await api.call('user.ensure', {}, { silent: true });
        if (!res.ok) return;
        const user = res.data.user;
        app.globalData.user = user;
        app.globalData.members = res.data.members || [];
        const nickname = user.nickname || '';
        const me = user.openid;
        this.setData({
            nickname,
            avatarChar: nickname ? nickname.slice(0, 1) : '?',
            members: (res.data.members || []).map((m) => ({
                openid: m.openid,
                label: m.nickname || '家人',
                isMe: m.openid === me,
            })),
        });
        // 邀请码：第三个人想加入时需要它（前两位自动进）
        const inv = await api.call('user.invite', {}, { silent: true });
        if (inv.ok) this.setData({ inviteCode: inv.data.code || '' });
    },

    copyInvite() {
        if (!this.data.inviteCode) return;
        wx.setClipboardData({
            data: this.data.inviteCode,
            success: () => wx.showToast({ title: '邀请码已复制', icon: 'none' }),
        });
    },

    // 还没加入的人：输邀请码
    async joinNow() {
        if (this.data.joining) return;
        this.setData({ joining: true });
        const r = await app.joinByInvite();
        this.setData({ joining: false });
        if (r.ok) this.loadUser();
    },

    editNickname() {
        const that = this;
        wx.showModal({
            title: '改昵称',
            editable: true,
            placeholderText: this.data.nickname || '对方点菜时会显示这个名字',
            success(r) {
                if (!r.confirm) return;
                const nickname = (r.content || '').trim();
                api.call('user.updateNickname', { nickname }).then((res) => {
                    if (res.ok) {
                        wx.showToast({ title: '改好了', icon: 'success' });
                        that.loadUser();
                    }
                });
            },
        });
    },

    goCalendar() {
        wx.navigateTo({ url: '/pages/calendar/calendar' });
    },

    goStats() {
        wx.navigateTo({ url: '/pages/stats/stats' });
    },

    goBackup() {
        wx.navigateTo({ url: '/pages/backup/backup' });
    },

    manageCategories() {
        const that = this;
        wx.showActionSheet({
            itemList: ['加一个分类', '删掉一个分类'],
            success(r) {
                if (r.tapIndex === 0) that.addCategory();
                else if (r.tapIndex === 1) that.pickDeleteCategory();
            },
        });
    },

    addCategory() {
        const that = this;
        wx.showModal({
            title: '新分类名',
            editable: true,
            placeholderText: '如：夜宵、甜品',
            success(r) {
                if (!r.confirm) return;
                api.call('category.create', { name: r.content || '' }).then((res) => {
                    if (!res.ok) {
                        wx.showToast({ title: res.message || '加不上，稍后再试', icon: 'none' });
                        return;
                    }
                    // 云端做了归一化查重：有「家常」再加「家常菜」不会重复建
                    if (res.data && res.data.duplicate) {
                        wx.showToast({
                            title: '已经有「' + res.data.existing + '」了',
                            icon: 'none',
                        });
                        return;
                    }
                    wx.showToast({ title: '加好了', icon: 'success' });
                    cache.setCache('menu', null);
                });
            },
        });
    },

    pickDeleteCategory() {
        api.call('category.list', {}).then((res) => {
            if (!res.ok) return;
            const cats = res.data.categories;
            if (cats.length === 0) {
                wx.showToast({ title: '没有可删的分类', icon: 'none' });
                return;
            }
            wx.showActionSheet({
                itemList: cats.slice(0, 6).map((c) => c.name),
                success(r) {
                    const hit = cats[r.tapIndex];
                    api.call('category.delete', { _id: hit._id }).then((r2) => {
                        if (r2.ok) {
                            wx.showToast({ title: '删掉了', icon: 'success' });
                            cache.setCache('menu', null);
                        }
                    });
                },
            });
        });
    },

    showAbout() {
        wx.showModal({
            title: '小李的食谱',
            content:
                '两个人共用的一本菜谱：点菜 → 买菜 → 做菜 → 打卡。\n\n数据存在微信云开发，每天凌晨会自动备份一份（保留最近 7 天）。\n\n提醒：这是体验版，千万别点「提交审核」或「发布」。',
            showCancel: false,
        });
    },
});
