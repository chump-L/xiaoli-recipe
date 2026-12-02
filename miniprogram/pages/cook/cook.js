const api = require('../../services/api');

const SESSION_KEY = 'cookSession';

Page({
    data: {
        loading: true,
        dishes: [], // {id,name,steps,cur,ingSummary}
        curIndex: 0,
        cur: null,
        curStepMinutes: 0,
        timerChips: [], // {key,dishName,stepNo,remain,remainText}
        showPrep: false,
        prepList: [],
    },

    onLoad(options) {
        this._orderId = options.orderId || '';
        this._dishIds = (options.dishes ? options.dishes.split(',') : []).filter(Boolean);
        this._timers = {}; // key -> {dishId,stepNo,endAt,handle}
        this._ready = false;
        this._visible = true;
        this.load();
    },

    onShow() {
        wx.setKeepScreenOn({ keepScreenOn: true });
        this._visible = true;
        if (this._ready) this.resumeTimers();
    },

    onUnload() {
        wx.setKeepScreenOn({ keepScreenOn: false });
        // 先存档再清计时器：反过来的话保存进去的是空计时器，退出就丢进度
        if (!this._finished) this.saveSession();
        this.clearAllTimers();
    },

    // 切走时把计时器挂起：之前 setInterval 一直在跑，到点 showModal 会盖在别的页面上
    onHide() {
        this._visible = false;
        this.pauseTimers();
        this.saveSession();
    },

    async load() {
        // 优先恢复本机进度
        const saved = wx.getStorageSync(SESSION_KEY);
        const sameOrder = saved && (!this._orderId || saved.orderId === this._orderId);
        if (saved && saved.dishes && saved.dishes.length > 0 && sameOrder) {
            const stillValid = await this.hydrate(saved.dishes.map((d) => d.id));
            if (stillValid) {
                const progress = {};
                saved.dishes.forEach((d) => (progress[d.id] = d.cur || 0));
                const dishes = this.data.dishes.map((d) =>
                    Object.assign({}, d, { cur: Math.min(progress[d.id] || 0, d.steps.length) })
                );
                this.setData(
                    {
                        dishes,
                        curIndex: Math.min(saved.curIndex || 0, dishes.length - 1),
                        loading: false,
                    },
                    () => {
                        this._ready = true;
                        this.syncCur();
                        this.restoreTimers(saved.timers);
                    }
                );
                return;
            }
        }
        const ok = await this.hydrate(this._dishIds);
        this._ready = true;
        if (!ok) this.setData({ loading: false, dishes: [] });
        else {
            this.showPrepList();
            this.setData({ loading: false });
            this.restoreTimers(sameOrder && saved ? saved.timers : null);
        }
    },

    async hydrate(ids) {
        if (!ids || ids.length === 0) return false;
        const details = await Promise.all(ids.map((id) => api.call('dish.detail', { _id: id })));
        const dishes = [];
        details.forEach((res) => {
            if (res.ok) {
                const d = res.data.dish;
                const ing = d.ingredients || {};
                const ingSummary = (ing.main || [])
                    .map((r) => r.name)
                    .concat((ing.aux || []).map((r) => r.name))
                    .join('、');
                dishes.push({
                    id: d._id,
                    name: d.name,
                    steps: d.steps || [],
                    cur: 0,
                    ingSummary: ingSummary || '—',
                });
            }
        });
        if (dishes.length === 0) return false;
        this.setData({ dishes });
        this.syncCur();
        return true;
    },

    // 备菜提醒：有分钟数的步骤提前列出，用时长的先做
    showPrepList() {
        const prep = [];
        this.data.dishes.forEach((d) => {
            d.steps.forEach((s, i) => {
                if (s.minutes && s.minutes >= 3) {
                    prep.push({ dishName: d.name, stepNo: i, text: s.text, minutes: s.minutes });
                }
            });
        });
        prep.sort((a, b) => b.minutes - a.minutes);
        if (prep.length > 0) {
            this.setData({ prepList: prep, showPrep: true });
        }
    },

    closePrep() {
        this.setData({ showPrep: false });
    },

    syncCur() {
        const cur = this.data.dishes[this.data.curIndex] || null;
        const minutes =
            cur && cur.cur < cur.steps.length ? Number(cur.steps[cur.cur].minutes) || 0 : 0;
        this.setData({ cur, curStepMinutes: minutes });
    },

    switchDish(e) {
        this.setData({ curIndex: Number(e.currentTarget.dataset.i) }, () => this.syncCur());
        this.saveSession();
    },

    prevStep() {
        const i = this.data.curIndex;
        const d = this.data.dishes[i];
        if (d.cur > 0) {
            this.setData({ ['dishes[' + i + '].cur']: d.cur - 1 }, () => this.syncCur());
            this.saveSession();
        }
    },

    nextStep() {
        const i = this.data.curIndex;
        const d = this.data.dishes[i];
        if (d.cur < d.steps.length) {
            this.setData({ ['dishes[' + i + '].cur']: d.cur + 1 }, () => this.syncCur());
            wx.vibrateShort({ type: 'light' });
            this.saveSession();
        }
    },

    startTimer() {
        const d = this.data.cur;
        const minutes = this.data.curStepMinutes;
        if (!d || !minutes) return;
        this.addTimer(d.id, d.name, d.cur, minutes);
    },

    restartTimer() {
        const d = this.data.cur;
        if (!d) return;
        const minutes = Number(d.steps[Math.min(d.cur, d.steps.length - 1)].minutes) || 0;
        if (!minutes) {
            wx.showToast({ title: '这一步没有设置分钟数', icon: 'none' });
            return;
        }
        this.addTimer(d.id, d.name, d.cur, minutes);
    },

    // 用「结束时间戳」而不是每秒减一：切后台/锁屏再回来，剩余时间是准的
    addTimer(dishId, dishName, stepNo, minutes) {
        const key = dishId + '_' + stepNo;
        if (this._timers[key] && this._timers[key].handle) {
            clearInterval(this._timers[key].handle);
        }
        this._timers[key] = {
            dishId,
            dishName,
            stepNo,
            endAt: Date.now() + minutes * 60000,
            handle: null,
        };
        this.startTick(key);
        this.renderTimers();
        this.saveSession();
        wx.showToast({ title: '开始计时', icon: 'none', duration: 800 });
    },

    startTick(key) {
        const t = this._timers[key];
        if (!t || t.handle) return;
        t.handle = setInterval(() => {
            const cur = this._timers[key];
            if (!cur) return;
            if (Date.now() >= cur.endAt) {
                clearInterval(cur.handle);
                delete this._timers[key];
                this.renderTimers();
                this.saveSession();
                this.onTimerDone(cur.dishName, cur.stepNo);
            } else {
                this.renderTimers();
            }
        }, 1000);
    },

    pauseTimers() {
        Object.keys(this._timers).forEach((k) => {
            const t = this._timers[k];
            if (t && t.handle) {
                clearInterval(t.handle);
                t.handle = null;
            }
        });
    },

    // 回到页面：过期的用 toast 提示（不抢弹窗），没过的接着走
    resumeTimers() {
        const expired = [];
        Object.keys(this._timers).forEach((k) => {
            const t = this._timers[k];
            if (!t) return;
            if (Date.now() >= t.endAt) {
                delete this._timers[k];
                expired.push(t);
            } else {
                this.startTick(k);
            }
        });
        this.renderTimers();
        if (expired.length > 0) {
            const names = expired.map((t) => '「' + t.dishName + '」第' + (t.stepNo + 1) + '步').join('、');
            wx.showToast({ title: '⏰ ' + names + ' 该看看了', icon: 'none', duration: 2500 });
            wx.vibrateLong({});
        }
    },

    restoreTimers(list) {
        if (!list || !this._visible) return;
        const now = Date.now();
        const expired = [];
        (list || []).forEach((t) => {
            if (!t || !t.endAt) return;
            const key = t.dishId + '_' + t.stepNo;
            if (t.endAt <= now) {
                expired.push(t);
                return;
            }
            this._timers[key] = {
                dishId: t.dishId,
                dishName: t.dishName,
                stepNo: t.stepNo,
                endAt: t.endAt,
                handle: null,
            };
            this.startTick(key);
        });
        this.renderTimers();
        if (expired.length > 0) {
            wx.showToast({ title: '有 ' + expired.length + ' 个计时已经结束了', icon: 'none', duration: 2000 });
        }
    },

    clearAllTimers() {
        Object.keys(this._timers).forEach((k) => {
            const t = this._timers[k];
            if (t && t.handle) clearInterval(t.handle);
        });
        this._timers = {};
    },

    renderTimers() {
        const chips = Object.keys(this._timers).map((key) => {
            const t = this._timers[key];
            const remain = Math.max(0, Math.ceil((t.endAt - Date.now()) / 1000));
            const m = Math.floor(remain / 60);
            const s = remain % 60;
            return {
                key,
                dishName: t.dishName,
                stepNo: t.stepNo,
                remain,
                remainText: m > 0 ? m + '分' + (s < 10 ? '0' + s : s) + '秒' : s + '秒',
            };
        });
        chips.sort((a, b) => a.remain - b.remain);
        this.setData({ timerChips: chips });
    },

    onTimerDone(dishName, stepNo) {
        if (!this._visible) return; // 不在这一页就不弹窗打扰
        wx.vibrateLong({ success: () => {} });
        wx.showModal({
            title: '⏰ 时间到',
            content: '「' + dishName + '」第 ' + (stepNo + 1) + ' 步计时结束了',
            showCancel: false,
            confirmText: '知道了',
        });
    },

    saveSession() {
        try {
            wx.setStorageSync(SESSION_KEY, {
                orderId: this._orderId,
                dishes: this.data.dishes,
                curIndex: this.data.curIndex,
                timers: Object.keys(this._timers).map((k) => {
                    const t = this._timers[k];
                    return { dishId: t.dishId, dishName: t.dishName, stepNo: t.stepNo, endAt: t.endAt };
                }),
                savedAt: Date.now(),
            });
        } catch (e) {
            // 忽略
        }
    },

    finishCook() {
        const that = this;
        wx.showModal({
            title: '开饭啦 🎉',
            content: '确认这单做好了？去拍照打分，这顿就记上啦',
            confirmText: '去打卡',
            success: async (r) => {
                if (!r.confirm) return;
                that._finished = true;
                that.clearAllTimers();
                try {
                    wx.removeStorageSync(SESSION_KEY);
                } catch (e) {}
                if (that._orderId) {
                    // 先把单关掉，买菜清单立刻停止带这单的料
                    await api.call('order.close', { orderId: that._orderId }, { silent: true });
                    wx.redirectTo({
                        url: '/pages/checkin/checkin?orderId=' + that._orderId,
                    });
                } else {
                    wx.redirectTo({ url: '/pages/checkin/checkin' });
                }
            },
        });
    },
});
