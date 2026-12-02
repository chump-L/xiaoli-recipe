/**
 * 本地 wx-server-sdk 模拟层：只需要跑通云函数逻辑，无网络、无真实数据库。
 * 用法：NODE_PATH=tests/mock node tests/run.js
 */
const store = {};
let seq = 0;

function clone(v) {
    return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function col(name) {
    if (!store[name]) store[name] = [];
    return store[name];
}

function getPath(doc, path) {
    return path.split('.').reduce((acc, k) => (acc == null ? acc : acc[k]), doc);
}

function setPath(doc, path, val) {
    const ks = path.split('.');
    let cur = doc;
    for (let i = 0; i < ks.length - 1; i++) {
        const k = ks[i];
        if (cur[k] == null) cur[k] = /^\d+$/.test(ks[i + 1]) ? [] : {};
        cur = cur[k];
    }
    cur[ks[ks.length - 1]] = val;
}

function cmd(type, v) {
    return { __cmd: type, v, parts: [] };
}

const command = {
    gte: (v) =>
        Object.assign(cmd('gte', v), {
            and: (o) => ({ __cmd: 'and', parts: [cmd('gte', v), o] }),
        }),
    lt: (v) => cmd('lt', v),
    lte: (v) => cmd('lte', v),
    gt: (v) => cmd('gt', v),
    eq: (v) => cmd('eq', v),
    neq: (v) => cmd('neq', v),
    in: (v) => cmd('in', v),
    nin: (v) => cmd('nin', v),
    inc: (v) => cmd('inc', v),
};

function matchVal(actual, cond) {
    if (cond && cond.__cmd) {
        switch (cond.__cmd) {
            case 'gte':
                return actual >= cond.v;
            case 'lte':
                return actual <= cond.v;
            case 'gt':
                return actual > cond.v;
            case 'lt':
                return actual < cond.v;
            case 'eq':
                return actual === cond.v;
            case 'neq':
                return actual !== cond.v;
            case 'in':
                return cond.v.indexOf(actual) >= 0;
            case 'nin':
                return cond.v.indexOf(actual) < 0;
            case 'and':
                return cond.parts.every((p) => matchVal(actual, p));
            default:
                return false;
        }
    }
    return actual === cond;
}

function matchDoc(doc, cond) {
    if (!cond) return true;
    return Object.keys(cond).every((k) => matchVal(getPath(doc, k), cond[k]));
}

function makeQuery(name) {
    const q = { _cond: null, _order: null, _limit: 50, _skip: 0, _field: null };
    q.where = (cond) => ((q._cond = cond), q);
    q.orderBy = (field, dir) => ((q._order = { field, dir }), q);
    q.limit = (n) => ((q._limit = n), q);
    q.skip = (n) => ((q._skip = n), q);
    // 字段投影：与云端一致，_id 默认保留，其余只留值为 true/1 的键
    q.field = (f) => ((q._field = f), q);
    const project = (doc) => {
        if (!q._field) return doc;
        const out = { _id: doc._id };
        Object.keys(q._field).forEach((k) => {
            if (q._field[k] && doc[k] !== undefined) out[k] = doc[k];
        });
        return out;
    };
    q.get = async () => {
        let rows = col(name).filter((d) => matchDoc(d, q._cond));
        if (q._order) {
            const { field, dir } = q._order;
            rows = rows.slice().sort((a, b) => {
                const x = getPath(a, field);
                const y = getPath(b, field);
                if (x === y) return 0;
                return (x > y ? 1 : -1) * (dir === 'desc' ? -1 : 1);
            });
        }
        return {
            data: clone(rows.slice(q._skip, q._skip + q._limit).map(project)),
        };
    };
    // 条件批量更新（真实 SDK 支持 collection.where().update()）
    q.update = async ({ data }) => {
        const hits = col(name).filter((d) => matchDoc(d, q._cond));
        hits.forEach((hit) => {
            Object.keys(data).forEach((k) => {
                const v = data[k];
                if (v && v.__cmd === 'inc') setPath(hit, k, (getPath(hit, k) || 0) + v.v);
                else setPath(hit, k, clone(v));
            });
        });
        return { stats: { updated: hits.length } };
    };
    q.count = async () => ({ total: col(name).filter((d) => matchDoc(d, q._cond)).length });
    q.add = async ({ data }) => {
        const doc = clone(data);
        if (!doc._id) doc._id = 'id_' + ++seq;
        col(name).push(doc);
        return { _id: doc._id };
    };
    q.doc = (id) => ({
        get: async () => {
            const hit = col(name).find((d) => d._id === id);
            if (!hit) throw new Error('document not found: ' + name + '/' + id);
            return { data: clone(hit) };
        },
        set: async ({ data }) => {
            const i = col(name).findIndex((d) => d._id === id);
            const doc = Object.assign(clone(data), { _id: id });
            if (i >= 0) col(name)[i] = doc;
            else col(name).push(doc);
            return { _id: id };
        },
        update: async ({ data }) => {
            const hit = col(name).find((d) => d._id === id);
            if (!hit) throw new Error('document not found: ' + name + '/' + id);
            Object.keys(data).forEach((k) => {
                const v = data[k];
                if (v && v.__cmd === 'inc') {
                    setPath(hit, k, (getPath(hit, k) || 0) + v.v);
                } else {
                    setPath(hit, k, clone(v));
                }
            });
            return { stats: { updated: 1 } };
        },
        remove: async () => {
            const i = col(name).findIndex((d) => d._id === id);
            if (i >= 0) col(name).splice(i, 1);
            return { stats: { removed: i >= 0 ? 1 : 0 } };
        },
    });
    return q;
}

let currentOpenid = 'A';

const db = {
    command,
    collection: (name) => makeQuery(name),
    createCollection: async (name) => {
        col(name);
        return { ok: true };
    },
    // 事务：本地直接顺序执行，commit/rollback 空实现即可
    startTransaction: async () => {
        const ops = [];
        const t = {
            collection: (name) => ({
                doc: (id) => ({
                    get: async () => {
                        const hit = col(name).find((d) => d._id === id);
                        if (!hit) throw new Error('document not found: ' + name + '/' + id);
                        return { data: clone(hit) };
                    },
                    update: async ({ data }) => {
                        ops.push({ name, id, data });
                    },
                }),
            }),
            commit: async () => {
                ops.forEach((op) => {
                    const hit = col(op.name).find((d) => d._id === op.id);
                    Object.keys(op.data).forEach((k) => setPath(hit, k, clone(op.data[k])));
                });
                ops.length = 0;
            },
            rollback: async () => {
                ops.length = 0;
            },
        };
        return t;
    },
};

const deletedFiles = [];
const uploaded = [];
let uploadSeq = 0;

const cloud = {
    DYNAMIC_CURRENT_ENV: 'mock-env',
    init() {},
    database: () => db,
    getWXContext: () => ({ OPENID: currentOpenid }),
    deleteFile: async ({ fileList }) => {
        (fileList || []).forEach((f) => deletedFiles.push(f));
        return { fileList: fileList || [] };
    },
    uploadFile: async ({ cloudPath }) => {
        const fileID = 'cloud://mock/' + cloudPath + '#' + ++uploadSeq;
        uploaded.push({ cloudPath, fileID });
        return { fileID };
    },
    getTempFileURL: async ({ fileList }) => ({
        fileList: (fileList || []).map((f) => ({ fileID: f, tempFileURL: 'https://mock/' + f })),
    }),
};

module.exports = cloud;
module.exports.__store = store;
module.exports.__deletedFiles = deletedFiles;
module.exports.__uploaded = uploaded;
module.exports.__setOpenid = (id) => {
    currentOpenid = id;
};
module.exports.__reset = () => {
    Object.keys(store).forEach((k) => delete store[k]);
    deletedFiles.length = 0;
    uploaded.length = 0;
    seq = 0;
    uploadSeq = 0;
};
