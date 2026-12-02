const config = require('./config');
const api = require('./services/api');

App({
    globalData: {
        appName: '小李的食谱',
        user: null, // { openid, nickname }
        members: [], // 两人成员列表，供“谁点的/谁掌勺”选择
        needInvite: false,
    },

    onLaunch() {
        if (!wx.cloud) {
            console.error('基础库过低，不支持云开发');
            return;
        }
        wx.cloud.init({
            env: config.ENV_ID,
            traceUser: true,
        });
        // 存成 promise：页面可以 await，避免成员列表还没回来就渲染
        this.ready = this.ensureIdentity();
    },

    // 页面统一调这个：等身份就绪（不会重复请求）
    ensureReady() {
        if (!this.ready) this.ready = this.ensureIdentity();
        return this.ready;
    },

    // 首次进入自动注册为共享菜谱本成员（前两位）；之后的成员需要邀请码
    async ensureIdentity() {
        const res = await api.call('user.ensure', {}, { silent: true });
        if (res.ok) {
            this.globalData.user = res.data.user;
            this.globalData.members = res.data.members || [];
            this.globalData.needInvite = false;
            return { ok: true };
        }
        if (res.code === 'NEED_INVITE' || res.code === 'NOT_MEMBER') {
            this.globalData.needInvite = true;
        }
        return { ok: false, code: res.code, message: res.message };
    },

    // 输入邀请码加入（「我的」页和首屏引导共用）
    joinByInvite() {
        return new Promise((resolve) => {
            wx.showModal({
                title: '输入邀请码',
                editable: true,
                placeholderText: '6 位数字，对方「我的」页可见',
                confirmText: '加入',
                success: async (r) => {
                    if (!r.confirm) {
                        resolve({ ok: false, cancelled: true });
                        return;
                    }
                    const res = await api.call(
                        'user.join',
                        { code: String(r.content || '').trim() },
                        { silent: true }
                    );
                    if (res.ok) {
                        this.globalData.user = res.data.user;
                        this.globalData.members = res.data.members || [];
                        this.globalData.needInvite = false;
                        wx.showToast({ title: '加入成功', icon: 'success' });
                        resolve({ ok: true });
                    } else {
                        wx.showToast({ title: res.message || '邀请码不对', icon: 'none' });
                        resolve({ ok: false });
                    }
                },
                fail: () => resolve({ ok: false, cancelled: true }),
            });
        });
    },

    // 页面入口：确保是本菜谱成员，不是就引导一次邀请码
    async ensureMember() {
        const r = await this.ensureReady();
        if (r.ok) return true;
        if (r.code === 'NEED_INVITE' || r.code === 'NOT_MEMBER') {
            const joined = await this.joinByInvite();
            return !!joined.ok;
        }
        return false;
    },
});
