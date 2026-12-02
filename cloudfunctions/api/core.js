/**
 * 云函数公共层：连接、分页、归一化、编号、文件清理、成员校验。
 * 业务模块（handlers/*）只从这里拿基础设施，彼此不互相依赖（shopping 例外）。
 */
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV, timeout: 60000 });

const db = cloud.database();
const _ = db.command;

const DEFAULT_CATEGORIES = ['荤菜', '素菜', '汤', '主食', '早餐', '调料'];
const MEAL_TYPES = ['早餐', '午餐', '晚餐'];
const DAY_MS = 24 * 60 * 60 * 1000;

const COLLECTIONS = [
    'meta',
    'users',
    'categories',
    'dishes',
    'orders',
    'cart',
    'shopping',
    'logs',
    'wants',
];

let baseReady = false;

function now() {
    return Date.now();
}

function todayStr() {
    const d = new Date(Date.now() + 8 * 60 * 60 * 1000); // 北京时间
    return d.toISOString().slice(0, 10);
}

function normalizeName(s) {
    return String(s || '').trim();
}

// 统一的业务错误：index.js 会把它转成 { ok:false, code, message }
function fail(code, message) {
    throw { code, message };
}

function makeInviteCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

// ============ 初始化（只跑一次） ============

async function ensureBase() {
    if (baseReady) return;
    // 初始化标记：之后每次冷启动只多读一条文档，不再重复建集合/全表扫描去重
    try {
        const mark = await db.collection('meta').doc('init').get();
        if (mark.data && mark.data.done) {
            baseReady = true;
            return;
        }
    } catch (e) {
        // 还没初始化过
    }

    for (const name of COLLECTIONS) {
        try {
            await db.createCollection(name);
        } catch (e) {
            // 集合已存在则忽略
        }
    }
    // 默认分类：逐个按名字补缺（并发下不再整批重复种）
    for (const name of DEFAULT_CATEGORIES) {
        try {
            const c = await db.collection('categories').where({ name }).count();
            if (c.total === 0) {
                await db.collection('categories').add({
                    data: { name, order: DEFAULT_CATEGORIES.indexOf(name) + 1 },
                });
            }
        } catch (e) {
            // 竞态下别人刚插入同名的，忽略
        }
    }
    // 点菜单编号计数器
    try {
        await db.collection('meta').add({ data: { _id: 'counters', orderSeq: 0 } });
    } catch (e) {
        // 已存在
    }
    // 共享菜篮 / 买菜清单 单条文档
    for (const col of ['cart', 'shopping', 'wants']) {
        try {
            await db.collection(col).add({
                data: { _id: 'shared', items: [], updatedAt: Date.now() },
            });
        } catch (e) {
            // 已存在
        }
    }
    // 邀请码：只有拿到它的人才能成为第三位成员（前两位自动加入）
    try {
        await db.collection('meta').add({ data: { _id: 'invite', code: makeInviteCode() } });
    } catch (e) {
        // 已存在
    }
    try {
        await db.collection('meta').add({ data: { _id: 'init', done: true, at: Date.now() } });
    } catch (e) {
        // 已存在
    }
    baseReady = true;
}

// ============ 查询助手 ============

// 云函数端单次 get 最多 100 条，超出会被静默截断；统一走分页拉全量
// field：字段投影。列表/统计接口只取用得到的字段，别把整份 steps/tips 搬下来
async function fetchAll(name, options) {
    const opt = options || {};
    const PAGE = 100;
    const max = opt.max || 3000;
    const out = [];
    for (let skip = 0; skip < max; skip += PAGE) {
        let q = db.collection(name);
        if (opt.where) q = q.where(opt.where);
        if (opt.field) q = q.field(opt.field);
        if (opt.orderBy) q = q.orderBy(opt.orderBy, opt.order || 'asc');
        const res = await q.skip(skip).limit(PAGE).get();
        out.push.apply(out, res.data);
        if (res.data.length < PAGE) break;
    }
    return out;
}

// 按 _id 批量取：in 的数组别太长，切成 50 一批
async function fetchByIds(name, ids) {
    const out = [];
    const list = Array.from(new Set((ids || []).filter(Boolean)));
    for (let i = 0; i < list.length; i += 50) {
        const chunk = list.slice(i, i + 50);
        const res = await db
            .collection(name)
            .where({ _id: _.in(chunk) })
            .limit(100)
            .get();
        out.push.apply(out, res.data);
    }
    return out;
}

// 分类归一化：全角转半角、去空白、去括注、忽略大小写，用来挡「家常菜 / 家常」这类重复
function catKey(name) {
    let s = String(name || '')
        .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
        .replace(/\s+/g, '')
        .replace(/[（(][^）)]*[）)]/g, '')
        .toLowerCase();
    // 「家常菜」「甜品类」去掉后缀再比；剩下的不足 2 字就不动，避免「白菜」被当成「白」
    const stripped = s.replace(/[菜类]$/, '');
    if (stripped.length >= 2) s = stripped;
    return s;
}

// 买菜清单每行的稳定标识，避免并发勾选时按数组下标改错行
function itemId() {
    return 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// 下单编号：事务自增，撤单不回收
async function nextOrderSeq() {
    const t = await db.startTransaction();
    try {
        const doc = await t.collection('meta').doc('counters').get();
        const seq = ((doc.data && doc.data.orderSeq) || 0) + 1;
        await t.collection('meta').doc('counters').update({ data: { orderSeq: seq } });
        await t.commit();
        return seq;
    } catch (e) {
        try {
            await t.rollback();
        } catch (e2) {
            // 事务可能已提交/已回滚
        }
        // 兜底：原子自增后再读，仍能保证不重号
        await db.collection('meta').doc('counters').update({ data: { orderSeq: _.inc(1) } });
        const d = await db.collection('meta').doc('counters').get();
        return d.data.orderSeq;
    }
}

// 撤单不占号：只有「被撤的正好是当前最大号」时才回退，不会把别人的号吃掉
async function releaseOrderSeq(seq) {
    if (!seq) return;
    try {
        await db
            .collection('meta')
            .where({ _id: 'counters', orderSeq: seq })
            .update({ data: { orderSeq: _.inc(-1) } });
    } catch (e) {
        // 回退失败不影响撤单本身
    }
}

// ============ 成员 ============

async function findMember(openid) {
    const res = await db.collection('users').where({ openid }).limit(1).get();
    return res.data[0] || null;
}

async function createMember(openid, nickname) {
    const data = { openid, nickname: nickname || '', joinedAt: now() };
    const added = await db.collection('users').add({ data });
    return Object.assign({ _id: added._id }, data);
}

async function listMembers() {
    const members = await db.collection('users').orderBy('joinedAt', 'asc').limit(15).get();
    return members.data;
}

async function getInviteCode() {
    try {
        const d = await db.collection('meta').doc('invite').get();
        return (d.data && d.data.code) || '';
    } catch (e) {
        return '';
    }
}

// ============ 云存储 ============

function isCloudFile(f) {
    return typeof f === 'string' && f.indexOf('cloud://') === 0;
}

async function deleteCloudFiles(list) {
    const files = (list || []).filter(isCloudFile);
    if (files.length === 0) return;
    // 单次最多 50 个
    for (let i = 0; i < files.length; i += 50) {
        await cloud
            .deleteFile({ fileList: files.slice(i, i + 50) })
            .catch((e) => console.error('[cleanup] deleteFile fail', e && e.message));
    }
}

function dishImages(dish) {
    if (!dish) return [];
    const out = [];
    if (dish.cover) out.push(dish.cover);
    (dish.steps || []).forEach((s) => {
        if (s && s.img) out.push(s.img);
    });
    return out;
}

// 只删「全库都不再引用」的图：菜谱封面/步骤图 + 打卡照片都算引用
async function removeUnreferencedFiles(files) {
    const list = (files || []).filter(isCloudFile);
    if (list.length === 0) return [];
    const [dishes, logs] = await Promise.all([fetchAll('dishes', {}), fetchAll('logs', {})]);
    const used = new Set();
    dishes.forEach((d) => dishImages(d).forEach((f) => used.add(f)));
    logs.forEach((lg) => (lg.photos || []).forEach((f) => used.add(f)));
    const orphan = list.filter((f) => !used.has(f));
    await deleteCloudFiles(orphan);
    return orphan;
}

module.exports = {
    cloud,
    db,
    _,
    DEFAULT_CATEGORIES,
    MEAL_TYPES,
    DAY_MS,
    now,
    todayStr,
    normalizeName,
    fail,
    ensureBase,
    fetchAll,
    fetchByIds,
    catKey,
    itemId,
    nextOrderSeq,
    releaseOrderSeq,
    findMember,
    createMember,
    listMembers,
    getInviteCode,
    deleteCloudFiles,
    dishImages,
    removeUnreferencedFiles,
};
