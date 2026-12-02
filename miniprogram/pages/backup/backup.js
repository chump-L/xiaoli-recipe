const api = require('../../services/api');

const app = getApp();

Page({
    data: {
        exporting: false,
        importing: false,
        importText: '',
        autoList: [],
        autoing: false,
    },

    onShow() {
        this.loadAuto();
    },

    // 每天凌晨云端自动备份，最近 7 份
    async loadAuto() {
        const member = await app.ensureMember();
        if (!member) return;
        const res = await api.call('backup.list', {}, { silent: true });
        if (res.ok) {
            const list = (res.data.list || []).slice().reverse().map((x) => ({
                date: x.date,
                sizeLabel: x.size ? Math.max(1, Math.round(x.size / 1024)) + ' KB' : '',
            }));
            this.setData({ autoList: list });
        }
    },

    async runAuto() {
        if (this.data.autoing) return;
        this.setData({ autoing: true });
        const res = await api.call('backup.auto', {});
        this.setData({ autoing: false });
        if (res.ok) {
            wx.showToast({ title: '已备份到云端', icon: 'success' });
            this.loadAuto();
        }
    },

    onImportText(e) {
        this.setData({ importText: e.detail.value });
    },

    async exportData() {
        if (this.data.exporting) return;
        this.setData({ exporting: true });
        const res = await api.call('backup.export', {});
        this.setData({ exporting: false });
        if (!res.ok) return;
        const json = JSON.stringify(res.data);
        // 优先落地成文件发微信；失败退回复制到剪贴板
        try {
            const fs = wx.getFileSystemManager();
            const path = `${wx.env.USER_DATA_PATH}/xiaoli-recipe-backup-${Date.now()}.json`;
            fs.writeFileSync(path, json, 'utf8');
            wx.shareFileMessage({
                filePath: path,
                fileName: '小李的食谱备份.json',
                success() {
                    wx.showToast({ title: '发给微信存档吧', icon: 'success' });
                },
                fail() {
                    wx.setClipboardData({
                        data: json,
                        success() {
                            wx.showToast({ title: '已复制备份 JSON', icon: 'none' });
                        },
                    });
                },
            });
        } catch (e) {
            wx.setClipboardData({
                data: json,
                success() {
                    wx.showToast({ title: '已复制备份 JSON', icon: 'none' });
                },
            });
        }
    },

    importData() {
        const that = this;
        let payload = null;
        try {
            payload = JSON.parse(this.data.importText);
        } catch (e) {
            wx.showToast({ title: 'JSON 格式不对，检查一下', icon: 'none' });
            return;
        }
        wx.showModal({
            title: '确认导入',
            content: '同名菜会跳过，确定开始导入吗？',
            success(r) {
                if (!r.confirm) return;
                that.setData({ importing: true });
                api.call('backup.import', { data: payload }).then((res) => {
                    that.setData({ importing: false });
                    if (res.ok) {
                        wx.showModal({
                            title: '导入完成',
                            content:
                                '导入 ' +
                                res.data.imported +
                                ' 道菜，跳过 ' +
                                res.data.skipped +
                                ' 条（同名或无效）。',
                            showCancel: false,
                        });
                        that.setData({ importText: '' });
                    }
                });
            },
        });
    },
});
