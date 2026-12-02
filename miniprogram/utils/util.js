/**
 * 通用工具：日期、食材解析、图片上传压缩。
 */
function todayStr(offsetDays) {
    const d = new Date(Date.now() + (offsetDays || 0) * 86400000);
    const t = new Date(d.getTime() + 8 * 3600000);
    return t.toISOString().slice(0, 10);
}

function fmtDate(ts) {
    if (!ts) return '';
    const t = new Date(ts + 8 * 3600000);
    return t.toISOString().slice(0, 10) + ' ' + t.toISOString().slice(11, 16);
}

function fmtDay(ts) {
    if (!ts) return '';
    return new Date(ts + 8 * 3600000).toISOString().slice(0, 10);
}

function weekLabel(dateStr) {
    const map = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const d = new Date(dateStr + 'T00:00:00+08:00');
    return isNaN(d.getTime()) ? '' : map[d.getDay()];
}

// 从步骤文本里解析计时分钟数，如「焖 8 分钟」→ 8
function parseMinutes(text) {
    const m = /(\d+)\s*分钟/.exec(text || '');
    return m ? Number(m[1]) : 0;
}

// 图片：压缩到长边 ≤1280 后上传云存储
function chooseAndUpload(folder) {
    return new Promise((resolve) => {
        wx.chooseMedia({
            count: 1,
            mediaType: ['image'],
            sizeType: ['compressed'],
            success(res) {
                const temp = res.tempFiles[0].tempFilePath;
                compress(temp)
                    .then((path) => uploadToCloud(path, folder))
                    .then((fileID) => resolve({ ok: true, fileID }))
                    .catch((e) => {
                        console.error('upload', e);
                        wx.showToast({ title: '图片上传失败', icon: 'none' });
                        resolve({ ok: false });
                    });
            },
            fail() {
                resolve({ ok: false, cancelled: true });
            },
        });
    });
}

function compress(src) {
    return new Promise((resolve) => {
        wx.getImageInfo({
            src,
            success(info) {
                const long = Math.max(info.width, info.height);
                if (long <= 1280) {
                    resolve(src);
                    return;
                }
                const scale = 1280 / long;
                wx.compressImage({
                    src,
                    quality: 80,
                    compressedWidth: Math.round(info.width * scale),
                    compressedHeight: Math.round(info.height * scale),
                    success(r) {
                        resolve(r.tempFilePath);
                    },
                    fail() {
                        resolve(src);
                    },
                });
            },
            fail() {
                resolve(src);
            },
        });
    });
}

function uploadToCloud(filePath, folder) {
    const ext = (/\.(\w+)$/.exec(filePath) || [, 'jpg'])[1];
    const path = folder + '/' + Date.now() + '_' + Math.floor(Math.random() * 10000) + '.' + ext;
    return new Promise((resolve, reject) => {
        wx.cloud.uploadFile({
            cloudPath: path,
            filePath,
            success(r) {
                resolve(r.fileID);
            },
            fail: reject,
        });
    });
}

// 图片：先压到长边 ≤1280 再上传云存储（打卡照片之前是原图直传）
function uploadImage(filePath, folder) {
    return compress(filePath)
        .then((path) => uploadToCloud(path, folder))
        .catch((e) => {
            console.error('upload', e);
            wx.showToast({ title: '图片上传失败', icon: 'none' });
            return '';
        });
}

module.exports = {
    todayStr,
    fmtDate,
    fmtDay,
    weekLabel,
    parseMinutes,
    chooseAndUpload,
    uploadToCloud,
    uploadImage,
};
