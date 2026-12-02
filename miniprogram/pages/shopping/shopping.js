const api = require('../../services/api');
const cache = require('../../utils/cache');
const { createPoller } = require('../../utils/poller');

const app = getApp();

Page({
    data: {
        loading: true,
        error: false,
        items: [],
        buyItems: [],
        pantryItems: [],
        buyCount: 0,
        pantryCount: 0,
        newName: '',
        syncHint: '',
    },

    onLoad() {
        const cached = cache.getCache('shopping', null);
        if (cached) this.applyItems(cached, true);
        this.refresh();
        // 另一个人勾选/加菜时，15 秒内这边就能看到
        this._poller = createPoller(() => this.syncPull(), 15000);
    },

    onShow() {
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

    // 清单指纹：用来判断「云端变了没有」，只比必要字段
    sig(items) {
        return (items || [])
            .map(
                (it) =>
                    (it.id || it.name) +
                    ':' +
                    (it.checked ? 1 : 0) +
                    ':' +
                    (it.pantry ? 1 : 0) +
                    ':' +
                    (it.amount === null || it.amount === undefined ? '' : it.amount) +
                    ':' +
                    (it.text || '')
            )
            .join('|');
    },

    flashHint(text) {
        if (this._hintTimer) clearTimeout(this._hintTimer);
        this.setData({ syncHint: text });
        this._hintTimer = setTimeout(() => this.setData({ syncHint: '' }), 3000);
    },

    // 轮询：只做静默比对，有差异才刷新并提示
    async syncPull() {
        if (this._syncing) return;
        this._syncing = true;
        try {
            const res = await api.call('shopping.get', {});
            if (!res.ok) return;
            const incoming = res.data.items || [];
            if (this.sig(incoming) === this.sig(this.data.items)) return;
            // 自己刚操作过，别被在途的旧响应覆盖
            if (Date.now() - (this._lastLocalAt || 0) < 2500) return;
            this.applyItems(incoming);
            this.flashHint('家人刚更新了买菜清单');
        } finally {
            this._syncing = false;
        }
    },

    decorate(items) {
        return (items || []).map((it, idx) =>
            Object.assign({}, it, {
                idx,
                amountLabel: it.amount
                    ? it.amount + (it.unit || '')
                    : it.text
                      ? it.text + (it.unit || '')
                      : it.unit || '适量',
            })
        );
    },

    // 拆成「要买的」和「家里有」两组，idx 始终指向云端数组下标
    applyItems(items) {
        const deco = this.decorate(items);
        const buyItems = deco.filter((it) => !it.pantry);
        const pantryItems = deco.filter((it) => it.pantry);
        cache.setCache('shopping', deco);
        this.setData({
            loading: false,
            error: false,
            items: deco,
            buyItems,
            pantryItems,
            buyCount: buyItems.filter((it) => !it.checked).length,
            pantryCount: pantryItems.length,
        });
    },

    async refresh(silent) {
        if (!silent) this.setData({ loading: this.data.items.length === 0, error: false });
        const member = await app.ensureMember();
        if (!member) {
            this.setData({ error: true, loading: false });
            return;
        }
        const res = await api.call('shopping.get', {});
        if (!res.ok) {
            if (this.data.items.length === 0) this.setData({ error: true, loading: false });
            return;
        }
        this.applyItems(res.data.items);
    },

    async toggleCheck(e) {
        const i = Number(e.currentTarget.dataset.i);
        const it = this.data.items[i];
        if (!it) return;
        const checked = !it.checked;
        // 本地先反馈，再同步云端
        this._lastLocalAt = Date.now();
        this.setData({ ['items[' + i + '].checked']: checked });
        const res = await api.call('shopping.setCheck', {
            id: it.id,
            name: it.name,
            index: i,
            checked,
        });
        this._lastLocalAt = Date.now();
        if (!res.ok) {
            wx.showToast({ title: res.message || '没同步上，请刷新', icon: 'none' });
            this.refresh(true);
            return;
        }
        const items = this.data.items.slice();
        items[i] = Object.assign({}, items[i], { checked });
        this.applyItems(items);
    },

    // 标记「家里有」：以后重算清单也不会再提醒买（盐、油、酱油这类常备）
    async togglePantry(e) {
        const i = Number(e.currentTarget.dataset.i);
        const it = this.data.items[i];
        if (!it) return;
        const next = !it.pantry;
        this._lastLocalAt = Date.now();
        const res = await api.call('shopping.setPantry', { name: it.name, pantry: next });
        this._lastLocalAt = Date.now();
        if (!res.ok) {
            wx.showToast({ title: res.message || '没标记成功', icon: 'none' });
            return;
        }
        const items = this.data.items.map((row, idx) =>
            idx === i ? Object.assign({}, row, { pantry: next }) : row
        );
        this.applyItems(items);
        wx.showToast({
            title: next ? '已记下，以后不再提醒' : '已放回要买清单',
            icon: 'none',
            duration: 1200,
        });
    },

    async addItem() {
        const name = this.data.newName.trim();
        if (!name) return;
        const res = await api.call('shopping.add', { name });
        this._lastLocalAt = Date.now();
        if (res.ok) {
            this.setData({ newName: '' });
            this.refresh(true);
            if (res.data && res.data.duplicate) {
                wx.showToast({ title: '清单里已有「' + name + '」，数量加上了', icon: 'none' });
            }
        }
    },

    onNewName(e) {
        this.setData({ newName: e.detail.value });
    },

    async removeItem(e) {
        const i = Number(e.currentTarget.dataset.i);
        const it = this.data.items[i];
        if (!it) return;
        const res = await api.call('shopping.remove', { id: it.id, name: it.name, index: i });
        this._lastLocalAt = Date.now();
        if (res.ok) this.refresh(true);
        else wx.showToast({ title: res.message || '删不掉，请刷新', icon: 'none' });
    },

    clearChecked() {
        const checked = this.data.items.filter((it) => it.checked).length;
        if (!checked) {
            wx.showToast({ title: '还没有划掉的东西', icon: 'none' });
            return;
        }
        wx.showModal({
            title: '清掉已买',
            content: '把这 ' + checked + ' 样从清单里拿掉？点菜单不变的话不会再冒出来。',
            confirmText: '清掉',
            success: (r) => {
                if (!r.confirm) return;
                api.call('shopping.clearChecked', {}).then((res) => {
                    this._lastLocalAt = Date.now();
                    if (res.ok) this.refresh(true);
                });
            },
        });
    },

    rebuild() {
        wx.showLoading({ title: '重算中' });
        api.call('shopping.rebuild', {}).then((res) => {
            wx.hideLoading();
            this._lastLocalAt = Date.now();
            if (res.ok) this.refresh(true);
        });
    },

    copyList() {
        const lines = this.data.buyItems.map(
            (it) => (it.checked ? '[已买] ' : '') + it.name + ' ' + it.amountLabel
        );
        if (lines.length === 0) {
            wx.showToast({ title: '要买的清单是空的', icon: 'none' });
            return;
        }
        wx.setClipboardData({
            data: '【买菜清单】\n' + lines.join('\n'),
            success() {
                wx.showToast({ title: '已复制，去发微信吧', icon: 'none' });
            },
        });
    },
});
