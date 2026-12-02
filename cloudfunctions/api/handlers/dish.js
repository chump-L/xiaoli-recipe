const core = require('../core');
const parseRecipeModule = require('../parseRecipe');

const db = core.db;
const _ = core._;

function sanitizeDishData(openid, data, isCreate) {
    const out = {};
    out.name = core.normalizeName(data.name);
    if (!out.name) core.fail('INVALID', '菜名不能为空');
    out.category = core.normalizeName(data.category) || '荤菜';
    out.cover = data.cover || '';
    out.ingredients = {
        main: Array.isArray(data.ingredients && data.ingredients.main)
            ? data.ingredients.main.filter((x) => core.normalizeName(x.name))
            : [],
        aux: Array.isArray(data.ingredients && data.ingredients.aux)
            ? data.ingredients.aux.filter((x) => core.normalizeName(x.name))
            : [],
        sauce: Array.isArray(data.ingredients && data.ingredients.sauce)
            ? data.ingredients.sauce.filter((x) => core.normalizeName(x.name))
            : [],
    };
    out.steps = (Array.isArray(data.steps) ? data.steps : [])
        .filter((s) => core.normalizeName(s.text))
        .map((s) => ({
            text: String(s.text),
            minutes: Number(s.minutes) > 0 ? Number(s.minutes) : 0,
            img: s.img || '',
        }));
    out.tips = String(data.tips || '');
    // 标签：去重、去空、单枚 ≤8 字、最多 6 个（用于菜单筛选和随机选菜）
    out.tags = [];
    (Array.isArray(data.tags) ? data.tags : []).forEach((t) => {
        const tag = core.normalizeName(t).slice(0, 8);
        if (tag && out.tags.indexOf(tag) < 0 && out.tags.length < 6) out.tags.push(tag);
    });
    out.difficulty = ['简单', '中等', '较难'].indexOf(data.difficulty) >= 0 ? data.difficulty : '简单';
    out.minutes = Number(data.minutes) > 0 ? Number(data.minutes) : 0;
    if (isCreate) {
        out.createdBy = openid;
        out.createdAt = core.now();
    }
    out.updatedAt = core.now();
    // 原料名冗余一份：列表页只投影这两个字段，不必把整张原料表拉下来算
    const names = [];
    let count = 0;
    ['main', 'aux', 'sauce'].forEach((k) => {
        (out.ingredients[k] || []).forEach((row) => {
            const n = core.normalizeName(row.name);
            if (!n) return;
            count++;
            if (names.indexOf(n) < 0) names.push(n);
        });
    });
    out.ingNames = names;
    out.ingCount = count;
    return out;
}

// 全量（含步骤/原料）——只有详情页、做菜页、备份需要
async function dishList() {
    const dishes = await core.fetchAll('dishes', { orderBy: 'createdAt', order: 'desc' });
    return { dishes };
}

// 轻量列表：菜单页、点菜单、确认页、日历、打卡页只需要「名字 + 分类 + 标签 + 原料名」
// 用字段投影真正少读：之前是整份文档拉下来再在内存里裁掉 steps，网络和计费都省不下来
async function dishBrief() {
    const dishes = await core.fetchAll('dishes', {
        orderBy: 'createdAt',
        order: 'desc',
        field: {
            name: true,
            cover: true,
            category: true,
            tags: true,
            minutes: true,
            difficulty: true,
            createdAt: true,
            updatedAt: true,
            ingNames: true,
            ingCount: true,
            ingredients: true, // 老数据没有 ingNames 时兜底
        },
    });
    const list = dishes.map((d) => {
        if (Array.isArray(d.ingNames)) {
            return {
                _id: d._id,
                name: d.name,
                cover: d.cover || '',
                category: d.category || '',
                tags: d.tags || [],
                minutes: d.minutes || 0,
                difficulty: d.difficulty || '简单',
                createdAt: d.createdAt || 0,
                updatedAt: d.updatedAt || 0,
                ingNames: d.ingNames,
                ingCount: d.ingCount || d.ingNames.length,
            };
        }
        const ing = d.ingredients || {};
        const names = [];
        let count = 0;
        ['main', 'aux', 'sauce'].forEach((k) => {
            (ing[k] || []).forEach((row) => {
                const n = core.normalizeName(row.name);
                if (!n) return;
                count++;
                if (names.indexOf(n) < 0) names.push(n);
            });
        });
        return {
            _id: d._id,
            name: d.name,
            cover: d.cover || '',
            category: d.category || '',
            tags: d.tags || [],
            minutes: d.minutes || 0,
            difficulty: d.difficulty || '简单',
            createdAt: d.createdAt || 0,
            updatedAt: d.updatedAt || 0,
            ingNames: names,
            ingCount: count,
        };
    });
    return { dishes: list };
}

async function dishDetail(openid, data) {
    const res = await db.collection('dishes').doc(data._id).get();
    return { dish: res.data };
}

// 截图识别菜谱：fileID（云存储里的菜谱截图）→ 云开发 AI+ 视觉模型直接看图提取 → 结构化菜谱
// （微信官方 OCR 接口仅限认证账号，个人主体不可用，故走平台托管大模型，免密钥）
const OCR_PROMPT = [
    '你是菜谱提取助手。请仔细看这张菜谱截图（可能来自小红书、下厨房等 App，页面里有 emoji、#话题#、点赞收藏数、作者名等干扰内容）。',
    '只提取菜谱本身，输出严格的 JSON，不要输出任何其他文字、解释或 markdown 代码块标记。格式：',
    '{"name":"菜名，不超过12字，去掉「的做法/食谱」等后缀","categoryGuess":"汤|主食|荤菜|素菜|早餐|调料 之一，不确定则空串","ingredients":{"main":[{"name":"原料名","amount":"用量"}],"aux":[],"sauce":[]},"steps":[{"text":"步骤描述一句话","minutes":数字分钟数}],"tips":"小贴士，没有则空串"}',
    '要求：',
    '1. 忽略 emoji、#话题#、点赞收藏数、作者昵称、正文里的废话感叹句（如「老公连吃3碗米饭」）',
    '2. 原料名和用量分开；「适量/少许/半个」也算用量；分类不清的调料（生抽、糖等）归 sauce，配菜归 aux',
    '3. 步骤整理成 3~8 步，每步一句话，保留关键火候和时长描述（如「小火焖3分钟」保留在 text 里）',
    '4. minutes 是这一步需要等待的分钟数（从文本里的「X分钟/半小时/X小时」换算），没有明确时长得 0',
    '5. 没有对应内容就给空数组或空串，不要编造',
].join('\n');

async function dishOcr(openid, data) {
    const parseRecipe = parseRecipeModule;
    const fileID = core.normalizeName(data.fileID);
    if (!fileID) core.fail('INVALID', '缺少图片 fileID');

    const t = await core.cloud.getTempFileURL({ fileList: [fileID] });
    const info = t.fileList && t.fileList[0];
    const url = info && info.tempFileURL;
    if (!url || (info.status && info.status !== 0)) {
        core.fail('INVALID', '图片读取失败，请重试');
    }

    let text = '';
    try {
        if (typeof core.cloud.ai !== 'function') {
            // wx-server-sdk < 4.0.1 没有 ai 入口，说明云端依赖没装对版本
            throw new Error('wx-server-sdk 版本过旧，缺少 cloud.ai：请重新部署云函数并勾选「云端安装依赖」');
        }
        const ai = core.cloud.ai();
        const model = ai.createModel('cloudbase');
        const res = await model.generateText(
            {
                model: 'hy-vision-2.0-instruct',
                messages: [
                    {
                        role: 'user',
                        content: [
                            { type: 'text', text: OCR_PROMPT },
                            { type: 'image_url', image_url: { url } },
                        ],
                    },
                ],
            },
            { timeout: 55000 }
        );
        text = (res && res.text) || '';
        // SDK 某些失败不抛异常而是把 error 挂在返回值上，这里兜底转成明确报错
        if (!text && res && res.error) {
            throw new Error(String((res.error && res.error.message) || res.error));
        }
    } catch (e) {
        console.error('[ocr] ai vision fail', (e && e.message) || e);
        const msg = String((e && e.message) || e || '');
        let hint = 'AI 识别失败，请重试';
        if (/403|AI_MODEL_NOT_SUPPORTED/i.test(msg)) {
            hint = 'AI 视觉模型未开通：可在云开发控制台「AI → 大模型」开通后重试，或改用「粘贴菜谱文字」';
        } else if (/not found|未开通|no such|permission|denied|model/i.test(msg)) {
            hint = 'AI 模型未开通：请到云开发控制台「AI+」开通视觉模型后重试';
        }
        core.fail('OCR_FAIL', hint + '（' + msg.slice(0, 80) + '）');
    }

    // 用完即删，不占存储
    core.cloud.deleteFile({ fileList: [fileID] }).catch(() => {});

    const raw = parseRecipe.extractJson(text);
    if (!raw) {
        // 模型没给出 JSON：当空结果处理，不误存
        return { parsed: parseRecipe.emptyAiRecipe(), empty: true };
    }
    const parsed = parseRecipe.sanitizeAiRecipe(raw, parseRecipe.stepMinutes);
    return { parsed, empty: parseRecipe.isEmptyRecipe(parsed) };
}

// 粘贴菜谱文字解析：纯规则，不依赖任何识别服务
async function dishParseText(openid, data) {
    const text = String((data && data.text) || '').trim();
    if (!text) core.fail('INVALID', '请先粘贴菜谱文字');
    if (text.length < 4) core.fail('INVALID', '文字太少了，多粘几行再试');
    const parsed = parseRecipeModule.parseRecipeText(text.slice(0, 8000));
    return { parsed, empty: parseRecipeModule.isEmptyRecipe(parsed) };
}

async function dishCreate(openid, data) {
    const doc = sanitizeDishData(openid, data, true);
    const res = await db.collection('dishes').add({ data: doc });
    return { _id: res._id };
}

async function dishUpdate(openid, data) {
    const ref = db.collection('dishes').doc(data._id);
    const old = await ref.get();
    if (data.expectedUpdatedAt && old.data.updatedAt !== data.expectedUpdatedAt) {
        // 并发冲突：后保存者确认覆盖
        return { ok: false, code: 'CONFLICT', data: { latest: old.data } };
    }
    const doc = sanitizeDishData(openid, data.data || data, false);
    await ref.update({ data: doc });
    // 换封面 / 删步骤图后，旧图不再被任何菜谱或打卡引用才清掉
    const kept = core.dishImages(doc);
    const removed = core.dishImages(old.data).filter((f) => kept.indexOf(f) < 0);
    if (removed.length > 0) await core.removeUnreferencedFiles(removed);
    return { _id: data._id };
}

async function dishDelete(openid, data) {
    const old = await db
        .collection('dishes')
        .doc(data._id)
        .get()
        .catch(() => null);
    await db.collection('dishes').doc(data._id).remove();
    // 进行中点菜单里引用了该菜则同步剔除，并重建买菜清单
    const active = await core.fetchAll('orders', { where: { status: '进行中' } });
    for (const order of active) {
        const remain = (order.items || []).filter((it) => it.dishId !== data._id);
        if (remain.length !== (order.items || []).length) {
            await db.collection('orders').doc(order._id).update({ data: { items: remain } });
        }
    }
    await require('./shopping').rebuildShopping();
    // 只清「没人再引用」的图：复制出来的菜可能共用同一张封面
    if (old && old.data) await core.removeUnreferencedFiles(core.dishImages(old.data));
    return {};
}

// 随机推荐：排除最近 7 天做过的
async function dishRandom(openid, data) {
    const days = Number(data.days) > 0 ? Number(data.days) : 7;
    const sinceStr = new Date(core.now() - days * core.DAY_MS + 8 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10); // cookDate 存 'YYYY-MM-DD' 字符串
    const recentLogs = await core.fetchAll('logs', { where: { cookDate: _.gte(sinceStr) } });
    const exclude = new Set();
    recentLogs.forEach((lg) =>
        (lg.items || []).forEach((it) => it.dishId && exclude.add(it.dishId))
    );
    const all = await core.fetchAll('dishes', {
        field: { name: true, cover: true, category: true, tags: true, minutes: true, difficulty: true },
    });
    const tag = core.normalizeName(data.tag);
    const scoped = tag ? all.filter((d) => (d.tags || []).indexOf(tag) >= 0) : all;
    const pool = scoped.filter((d) => !exclude.has(d._id));
    const list = pool.length > 0 ? pool : scoped;
    if (list.length === 0) return { dish: null };
    const dish = list[Math.floor(Math.random() * list.length)];
    return { dish };
}

module.exports = {
    dishList,
    dishBrief,
    dishDetail,
    dishOcr,
    dishParseText,
    dishCreate,
    dishUpdate,
    dishDelete,
    dishRandom,
};
