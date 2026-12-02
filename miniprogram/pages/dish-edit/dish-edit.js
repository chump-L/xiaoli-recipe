const api = require('../../services/api');
const util = require('../../utils/util');

const PAGE = '/pages/dish-edit/dish-edit';

Page({
    data: {
        categoryNames: [],
        categoryName: '荤菜',
        categoryIndex: 0,
        difficulties: ['简单', '中等', '较难'],
        difficultyIndex: 0,
        name: '',
        minutes: '',
        tips: '',
        cover: '',
        ingGroups: [
            { key: 'main', label: '主料', rows: [] },
            { key: 'aux', label: '辅料', rows: [] },
            { key: 'sauce', label: '调料', rows: [] },
        ],
        steps: [],
        presetTags: ['快手', '下饭', '硬菜', '宴客', '减脂', '儿童', '空气炸锅', '一锅出', '煲汤', '甜品'],
        tags: [],
        extraTags: [],
        tagOn: {},
        customTag: '',
        saving: false,
        ocrLoading: false,
        pasteOpen: false,
        pasteText: '',
        pasteLoading: false,
    },

    onLoad(options) {
        this._id = options.id || '';
        this._expectedUpdatedAt = null;
        this._dirty = false;
        this.loadCategories();
        if (this._id) {
            wx.setNavigationBarTitle({ title: '改一道菜' });
            this.loadDish();
        }
    },

    // 有改动就拦一下返回，别让人白填一屏
    touch() {
        if (this._dirty) return;
        this._dirty = true;
        if (wx.enableAlertBeforeUnload) {
            wx.enableAlertBeforeUnload({ message: '菜谱还没保存，确定离开吗？' });
        }
    },

    clearDirty() {
        this._dirty = false;
        if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
    },

    async loadCategories() {
        const res = await api.call('category.list', {});
        if (!res.ok) return;
        const names = res.data.categories.map((c) => c.name);
        const idx = names.indexOf(this.data.categoryName);
        this.setData({ categoryNames: names, categoryIndex: idx >= 0 ? idx : 0 });
        if (this._pendingCategory) {
            const i2 = names.indexOf(this._pendingCategory);
            if (i2 >= 0) this.setData({ categoryName: this._pendingCategory, categoryIndex: i2 });
            this._pendingCategory = '';
        }
    },

    async loadDish() {
        const res = await api.call('dish.detail', { _id: this._id });
        if (!res.ok) return;
        const d = res.data.dish;
        const ing = d.ingredients || {};
        this._expectedUpdatedAt = d.updatedAt;
        this.setData({
            name: d.name,
            minutes: d.minutes ? String(d.minutes) : '',
            tips: d.tips || '',
            cover: d.cover || '',
            difficultyIndex: Math.max(0, this.data.difficulties.indexOf(d.difficulty)),
            ingGroups: [
                { key: 'main', label: '主料', rows: this.normRows(ing.main) },
                { key: 'aux', label: '辅料', rows: this.normRows(ing.aux) },
                { key: 'sauce', label: '调料', rows: this.normRows(ing.sauce) },
            ],
            steps: (d.steps || []).map((s) => ({
                text: s.text,
                minutes: s.minutes || util.parseMinutes(s.text),
                img: s.img || '',
                _imgTmp: false,
            })),
        });
        this._pendingCategory = d.category;
        this.syncTags(d.tags || []);
        if (this.data.categoryNames.length) {
            const idx = this.data.categoryNames.indexOf(d.category);
            if (idx >= 0) this.setData({ categoryName: d.category, categoryIndex: idx });
        }
    },

    normRows(rows) {
        return (rows || []).map((r) => ({
            name: r.name || '',
            amount: r.amount === null || r.amount === undefined ? '' : String(r.amount),
        }));
    },

    onName(e) {
        this.touch();
        this.setData({ name: e.detail.value });
    },
    onMinutes(e) {
        this.touch();
        this.setData({ minutes: e.detail.value });
    },
    onTips(e) {
        this.touch();
        this.setData({ tips: e.detail.value });
    },
    onCategory(e) {
        const i = Number(e.detail.value);
        this.setData({
            categoryIndex: i,
            categoryName: this.data.categoryNames[i] || '荤菜',
        });
    },
    onDifficulty(e) {
        this.setData({ difficultyIndex: Number(e.detail.value) });
    },

    // 标签：点一下加上，再点一下去掉（最多 6 个）
    syncTags(tags) {
        const preset = this.data.presetTags || [];
        const on = {};
        tags.forEach((t) => (on[t] = true));
        this.setData({
            tags,
            tagOn: on,
            extraTags: tags.filter((t) => preset.indexOf(t) < 0),
        });
    },

    toggleTag(e) {
        this.touch();
        const tag = String(e.currentTarget.dataset.tag || '').trim();
        if (!tag) return;
        const tags = this.data.tags.slice();
        const i = tags.indexOf(tag);
        if (i >= 0) tags.splice(i, 1);
        else {
            if (tags.length >= 6) {
                wx.showToast({ title: '最多 6 个标签', icon: 'none' });
                return;
            }
            tags.push(tag);
        }
        this.syncTags(tags);
    },

    onCustomTag(e) {
        this.setData({ customTag: e.detail.value });
    },

    addCustomTag() {
        const tag = this.data.customTag.trim().slice(0, 8);
        if (!tag) return;
        if (this.data.tags.indexOf(tag) >= 0) {
            this.setData({ customTag: '' });
            return;
        }
        if (this.data.tags.length >= 6) {
            wx.showToast({ title: '最多 6 个标签', icon: 'none' });
            return;
        }
        this.syncTags(this.data.tags.concat([tag]));
        this.setData({ customTag: '' });
    },

    onIngField(e) {
        this.touch();
        const g = Number(e.currentTarget.dataset.g);
        const i = Number(e.currentTarget.dataset.i);
        const f = e.currentTarget.dataset.f;
        const key = 'ingGroups[' + g + '].rows[' + i + '].' + f;
        this.setData({ [key]: e.detail.value });
    },

    addIng(e) {
        this.touch();
        const g = Number(e.currentTarget.dataset.g);
        const key = 'ingGroups[' + g + '].rows';
        const rows = this.data.ingGroups[g].rows.concat([{ name: '', amount: '' }]);
        this.setData({ [key]: rows });
    },

    delIng(e) {
        this.touch();
        const g = Number(e.currentTarget.dataset.g);
        const i = Number(e.currentTarget.dataset.i);
        const rows = this.data.ingGroups[g].rows.filter((_, idx) => idx !== i);
        this.setData({ ['ingGroups[' + g + '].rows']: rows });
    },

    onStepText(e) {
        this.touch();
        const i = Number(e.currentTarget.dataset.i);
        const text = e.detail.value;
        const cur = this.data.steps[i];
        // 文本里的「X 分钟」自动落到计时字段（用户没手填时）
        const auto = util.parseMinutes(text);
        const minutes = cur.minutes || auto;
        this.setData({
            ['steps[' + i + '].text']: text,
            ['steps[' + i + '].minutes']: minutes,
        });
    },

    onStepMinutes(e) {
        this.touch();
        const i = Number(e.currentTarget.dataset.i);
        this.setData({ ['steps[' + i + '].minutes']: Number(e.detail.value) || 0 });
    },

    addStep() {
        this.touch();
        const steps = this.data.steps.concat([{ text: '', minutes: 0, img: '' }]);
        this.setData({ steps });
    },

    delStep(e) {
        this.touch();
        const i = Number(e.currentTarget.dataset.i);
        const steps = this.data.steps.filter((_, idx) => idx !== i);
        this.setData({ steps });
    },

    async chooseCover() {
        const r = await util.chooseAndUpload('dishes/covers');
        if (r.ok) {
            this.touch();
            this.setData({ cover: r.fileID });
        }
    },

    // ===== 截图识别菜谱 =====
    async onOcr() {
        if (this.data.ocrLoading) return;
        const img = await util.chooseAndUpload('dishes/ocr');
        if (!img.ok) return; // 用户取消
        this.setData({ ocrLoading: true });
        wx.showLoading({ title: '识别中…', mask: true });
        const res = await api.call('dish.ocr', { fileID: img.fileID }, { silent: true });
        wx.hideLoading();
        this.setData({ ocrLoading: false });
        this.handleParsed(res, '没认出菜谱内容，换张更清晰的图试试');
    },

    // ===== 粘贴菜谱文字解析（不依赖识别服务）=====
    onTogglePaste() {
        this.setData({ pasteOpen: !this.data.pasteOpen });
    },

    onPasteInput(e) {
        this.setData({ pasteText: e.detail.value });
    },

    onPasteClear() {
        this.setData({ pasteText: '' });
    },

    async onParseText() {
        if (this.data.pasteLoading) return;
        const text = String(this.data.pasteText || '').trim();
        if (text.length < 4) {
            wx.showToast({ title: '先粘贴菜谱文字', icon: 'none' });
            return;
        }
        this.setData({ pasteLoading: true });
        wx.showLoading({ title: '解析中…', mask: true });
        const res = await api.call('dish.parseText', { text }, { silent: true });
        wx.hideLoading();
        this.setData({ pasteLoading: false });
        const filled = this.handleParsed(res, '没解析出菜谱，检查下有没有粘全（原料和步骤）');
        if (filled) this.setData({ pasteOpen: false, pasteText: '' });
    },

    // 识别/解析结果统一处理：失败弹窗、空结果提示、成功回填
    handleParsed(res, emptyTip) {
        if (!res || !res.ok) {
            wx.showModal({
                title: '识别失败',
                content: String((res && res.message) || '网络开小差了').slice(0, 120),
                confirmText: '知道啦',
                showCancel: false,
            });
            return false;
        }
        const p = res.data.parsed;
        if (res.data.empty) {
            wx.showToast({ title: emptyTip || '没认出菜谱内容', icon: 'none', duration: 2500 });
            return false;
        }
        this.applyOcr(p);
        return true;
    },

    applyOcr(p) {
        this.touch();
        // 表单里已经有内容时，先确认再覆盖
        const hasContent =
            this.data.name.trim() ||
            this.data.steps.length > 0 ||
            this.data.ingGroups[0].rows.length > 0;
        const fill = () => {
            const patch = {
                ingGroups: [
                    { key: 'main', label: '主料', rows: p.ingredients.main.map((r) => ({ name: r.name, amount: r.amount || '' })) },
                    { key: 'aux', label: '辅料', rows: p.ingredients.aux.map((r) => ({ name: r.name, amount: r.amount || '' })) },
                    { key: 'sauce', label: '调料', rows: p.ingredients.sauce.map((r) => ({ name: r.name, amount: r.amount || '' })) },
                ],
                steps: p.steps.map((s) => ({ text: s.text, minutes: s.minutes || 0, img: '' })),
            };
            if (p.name) patch.name = p.name;
            if (p.tips) patch.tips = p.tips;
            if (!this.data.minutes && p.minutesTotal) patch.minutes = String(p.minutesTotal);
            if (p.categoryGuess) {
                const idx = this.data.categoryNames.indexOf(p.categoryGuess);
                if (idx >= 0) {
                    patch.categoryIndex = idx;
                    patch.categoryName = p.categoryGuess;
                }
            }
            this.setData(patch);
            wx.showToast({ title: '已填入，检查一下再保存', icon: 'none', duration: 2500 });
        };
        if (!hasContent) {
            fill();
            return;
        }
        const summary = [
            p.name ? '《' + p.name + '》' : '菜谱',
            p.ingredients.main.length + p.ingredients.aux.length + p.ingredients.sauce.length + ' 种原料',
            p.steps.length + ' 个步骤',
        ].join('，');
        wx.showModal({
            title: '识别完成',
            content: '识别到 ' + summary + '。要覆盖表单里现有的内容吗？',
            confirmText: '覆盖填入',
            cancelText: '算了',
            success(r) {
                if (r.confirm) fill();
            },
        });
    },

    async chooseStepImg(e) {
        const i = Number(e.currentTarget.dataset.i);
        const r = await util.chooseAndUpload('dishes/steps');
        if (r.ok) {
            this.touch();
            this.setData({ ['steps[' + i + '].img']: r.fileID });
        }
    },

    collectPayload() {
        const d = this.data;
        const ing = { main: [], aux: [], sauce: [] };
        d.ingGroups.forEach((group) => {
            ing[group.key] = group.rows
                .filter((r) => r.name.trim())
                .map((r) => ({
                    name: r.name.trim(),
                    amount: r.amount.trim(),
                    unit: '',
                }));
        });
        const steps = d.steps
            .filter((s) => s.text.trim())
            .map((s) => ({
                text: s.text.trim(),
                minutes: Number(s.minutes) || util.parseMinutes(s.text),
                img: s.img || '',
            }));
        return {
            name: d.name.trim(),
            category: d.categoryName,
            difficulty: d.difficulties[d.difficultyIndex],
            minutes: Number(d.minutes) || 0,
            cover: d.cover,
            tips: d.tips.trim(),
            tags: d.tags || [],
            ingredients: ing,
            steps,
        };
    },

    validate(payload) {
        if (!payload.name) {
            wx.showToast({ title: '菜名得填一个', icon: 'none' });
            return false;
        }
        if (payload.steps.length === 0) {
            wx.showToast({ title: '至少写一步做法', icon: 'none' });
            return false;
        }
        return true;
    },

    async save() {
        if (this.data.saving) return;
        const payload = this.collectPayload();
        if (!this.validate(payload)) return;
        // 没有原料的菜会进买菜清单，却带不出任何材料，先问一句
        const ingCount = ['main', 'aux', 'sauce'].reduce(
            (n, k) => n + ((payload.ingredients[k] || []).length),
            0
        );
        if (ingCount === 0 && !this._ingConfirmed) {
            const toFill = await new Promise((resolve) => {
                wx.showModal({
                    title: '还没填原料',
                    content: '保存后它会进买菜清单，但带不出任何材料。要现在补吗？',
                    cancelText: '先存着',
                    confirmText: '去补原料',
                    success: (r) => resolve(r.confirm),
                    fail: () => resolve(false),
                });
            });
            if (toFill) {
                wx.pageScrollTo({ selector: '#ing-section', duration: 250, offsetTop: -20 });
                return;
            }
            this._ingConfirmed = true;
        }
        this.setData({ saving: true });
        let res;
        if (this._id) {
            res = await api.call('dish.update', {
                _id: this._id,
                data: payload,
                expectedUpdatedAt: this._expectedUpdatedAt,
            });
            if (res.ok === false && res.code === 'CONFLICT') {
                this.setData({ saving: false });
                const that = this;
                wx.showModal({
                    title: '对方已修改',
                    content: '「' + payload.name + '」刚被另一个人改过，要覆盖 TA 的修改吗？',
                    confirmText: '覆盖',
                    success(r) {
                        if (!r.confirm) return;
                        that._expectedUpdatedAt = null;
                        that.save();
                    },
                });
                return;
            }
        } else {
            res = await api.call('dish.create', payload);
        }
        this.setData({ saving: false });
        if (res.ok) {
            this.clearDirty();
            wx.showToast({ title: '已保存', icon: 'success' });
            setTimeout(() => wx.navigateBack(), 600);
        }
    },
});
