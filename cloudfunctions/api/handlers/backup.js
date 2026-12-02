const core = require('../core');

const db = core.db;
const KEEP = 7; // 云端自动备份最多留 7 份

async function backupExport() {
    const [categories, dishes, logs, orders] = await Promise.all([
        core.fetchAll('categories', { orderBy: 'order', order: 'asc' }),
        core.fetchAll('dishes', { max: 5000 }),
        core.fetchAll('logs', { max: 5000 }),
        core.fetchAll('orders', { max: 5000 }),
    ]);
    return {
        version: 1,
        exportedAt: core.now(),
        categories,
        dishes,
        logs,
        orders,
    };
}

async function backupImport(openid, data) {
    const payload = data.data || {};
    // 分类按名字合并
    const cats = Array.isArray(payload.categories) ? payload.categories : [];
    const existingCats = await core.fetchAll('categories', {});
    const catNames = new Set(existingCats.map((c) => c.name));
    let order = existingCats.length + 1;
    for (const c of cats) {
        const name = core.normalizeName(c.name);
        if (!name || catNames.has(name)) continue;
        catNames.add(name);
        await db.collection('categories').add({ data: { name, order: order++ } });
    }
    // 菜谱同名跳过
    const dishes = Array.isArray(payload.dishes) ? payload.dishes : [];
    const existing = await core.fetchAll('dishes', { max: 5000 });
    const names = new Set(existing.map((d) => d.name));
    let imported = 0;
    let skipped = 0;
    for (const d of dishes) {
        const doc = d || {};
        if (!core.normalizeName(doc.name) || names.has(core.normalizeName(doc.name))) {
            skipped++;
            continue;
        }
        names.add(core.normalizeName(doc.name));
        await db.collection('dishes').add({
            data: Object.assign({}, doc, {
                createdBy: openid,
                createdAt: core.now(),
                updatedAt: core.now(),
            }),
        });
        imported++;
    }
    return { imported, skipped };
}

// 自动备份：每天定时把全量数据打包成 JSON 丢进云存储，只留最近 7 份
async function backupAuto() {
    const data = await backupExport();
    const date = core.todayStr();
    const cloudPath = 'backups/auto-' + date + '.json';
    const up = await core.cloud.uploadFile({
        cloudPath,
        fileContent: Buffer.from(JSON.stringify(data), 'utf8'),
    });

    let list = [];
    try {
        const doc = await db.collection('meta').doc('backups').get();
        list = (doc.data && doc.data.list) || [];
    } catch (e) {
        list = [];
    }
    list = list.filter((x) => x.date !== date);
    list.push({ date, fileID: up.fileID, size: JSON.stringify(data).length });
    list.sort((a, b) => (a.date < b.date ? -1 : 1));
    const drop = list.length > KEEP ? list.slice(0, list.length - KEEP) : [];
    if (drop.length > 0) await core.deleteCloudFiles(drop.map((d) => d.fileID));
    list = list.slice(-KEEP);
    await db.collection('meta').doc('backups').set({ data: { list } });
    return { date, fileID: up.fileID, kept: list.length, dropped: drop.length };
}

async function backupList() {
    try {
        const doc = await db.collection('meta').doc('backups').get();
        return { list: (doc.data && doc.data.list) || [] };
    } catch (e) {
        return { list: [] };
    }
}

module.exports = { backupExport, backupImport, backupAuto, backupList };
