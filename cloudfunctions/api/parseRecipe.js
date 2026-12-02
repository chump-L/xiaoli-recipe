/**
 * 菜谱文本解析器：把 OCR 识别出的菜谱文字解析成结构化菜谱。
 * 纯函数、零依赖，可单独 node 测试。
 *
 * 处理两种典型版式：
 * A. 带分区标题（主料/辅料/调料/做法/小贴士）——按标题归桶
 * B. 无标题流水账——靠「有用量」和「有动词/序号」启发式分类
 */
'use strict';

// ---------- 分区标题识别 ----------

const HEADERS = [
    { bucket: 'steps', re: /^(做法步骤|烹饪步骤|制作步骤|制作过程|烹饪方法|烹饪做法|做法流程|操作步骤|步骤如下)[：:（(]?[）)\s]*$/ },
    { bucket: 'steps', re: /^(做法|步骤|做法一|做法1|流程|怎么做)[：:（(]?[）)\s]*$/ },
    { bucket: 'main', re: /^(主料|用料|食材|材料|原料|准备材料|需要食材|所需材料)[：:、\s]*$/ },
    { bucket: 'aux', re: /^(辅料|配菜|配菜用料)[：:、\s]*$/ },
    { bucket: 'sauce', re: /^(调料|调味料|调料汁|腌料|酱料|酱汁|料汁)[：:、\s]*$/ },
    { bucket: 'tips', re: /^(小贴士|贴士|小窍门|窍门|小提示|温馨提示|注意事项|注意)[：:（(]?[）)\s]*$/ },
];

// 有序号开头的行：1. / 1、 / 1） / (1) / 第1步 / 步骤一 / 一、
const STEP_NUM_RE = /^(?:[（(]?\d{1,2}[）)]?[\.、：:）)\s]|第\s*[\d一二三四五六七八九十]{1,3}\s*步[：:、\s]|步骤\s*[\d一二三四五六七八九十]{1,3}[：:、\s]?|[一二三四五六七八九十]{1,3}[、.：:]\s*)/;

const AMOUNT_LIKE_RE = /\d|[半几适量少许各克斤两毫升升勺个只片根段颗滴把包块条枚张杯茶匙匙盅]|(?:大|小|茶|汤)匙/;

// 步骤动词（无标题流水账时判断一行是不是做法）
const VERB_RE = /(煮|炒|切|放|加|煎|炸|蒸|炖|焖|烤|腌|拌|烧|倒|焯|氽|汆|烫|热锅|起锅|出锅|装盘|盛出|大火|小火|中火|翻炒|搅匀|搅拌|腌制|备用|烧开|收汁|盖上|冲净|沥干|剪去|挑出|去皮|切片|切块|剁|泡|刷|抹|卷|裹|淋|撒|扣|勾|焯)/;

const TITLE_SUFFIX_RE = /(的)?(家常做法|正宗做法|做法大全|简易做法|详细做法|家常做法大全|做法|食谱|菜谱|怎么做|怎么做好吃|怎么做好?吃又简单|如何做好吃|家常菜教程|教程)$/;

// ---------- 工具 ----------

function normalizeLine(s) {
    return String(s || '')
        .replace(/[　\t]+/g, ' ')
        .replace(/^[＞>「『"']+\s*/, '')
        .replace(/\s*[」』"']+$/, '')
        .trim();
}

function stripBullet(s) {
    return s.replace(/^[-•·*●○◆▪️]+\s*/, '').trim();
}

function stripStepNum(s) {
    return s.replace(STEP_NUM_RE, '').trim();
}

function extractTitle(line) {
    const raw = stripBullet(line);
    if (!raw || raw.length > 20) return '';
    if (STEP_NUM_RE.test(raw)) return '';
    if (AMOUNT_LIKE_RE.test(raw)) return '';
    let name = raw.replace(TITLE_SUFFIX_RE, '').replace(/[「」"'：:（(].*$/, '').trim();
    if (!name || name.length > 15) return '';
    return name;
}

// 「猪肋排 500克」「盐：适量」「大虾（12只）」→ { name, amount }
// 用量开头的特征：数字/半/几/适量/少许…（允许「约」「各」前缀）
const AMOUNT_TAIL_RE = /^(?:约|各|大概|大约)?\s*(?:\d|半|几|适量|少许|一点点|按口味)/;

function parseIngredient(line) {
    const raw = stripBullet(line).replace(/[。；;]+$/, '').trim();
    if (!raw) return null;
    // 名称收尾清理：去掉「一条/两只/3片」这类数量后缀、以及不带用量的括号备注
    const tidy = (n) => {
        n = n.replace(/[一二两三四五六七八九十\d]+[条只根个片块颗份张枚段]$/, '').trim();
        return n;
    };
    // 1. 冒号分隔：「冰糖：8颗」
    let m = raw.match(/^(.{1,20}?)\s*[：:]\s*(.+)$/);
    if (m) return { name: tidy(m[1].trim()), amount: m[2].trim() };
    // 2. 名称 + 空格 + 用量：「猪肋排 500克」「鲈鱼 1条（约500克）」「红椒 半个」
    m = raw.match(/^(.{1,20}?)[\s\u3000]+(.{1,24})$/);
    if (m && AMOUNT_TAIL_RE.test(m[2])) return { name: tidy(m[1].trim()), amount: m[2].trim() };
    // 3. 名称（用量）：「大虾（12只）」
    m = raw.match(/^(.{1,20}?)\s*[（(](.+?)[）)]\s*$/);
    if (m && AMOUNT_LIKE_RE.test(m[2])) return { name: tidy(m[1].trim()), amount: m[2].trim() };
    // 4. 逗号分隔：「猪肋排，500克」
    m = raw.match(/^(.{1,20}?)\s*[，,、]\s*(.{1,24})$/);
    if (m && AMOUNT_LIKE_RE.test(m[2])) return { name: tidy(m[1].trim()), amount: m[2].trim() };
    // 5. 紧贴数字：「五花肉300克」
    m = raw.match(/^(\D{1,12}?)(\d[\d.\/]*\s*[^\s]{0,6})$/);
    if (m && AMOUNT_LIKE_RE.test(m[2])) return { name: tidy(m[1].trim()), amount: m[2].trim() };
    // 6. 纯名称：剥掉非用量括号备注（「大葱（切丝）」→ 大葱）
    const pm = raw.match(/^(.{1,20}?)\s*[（(]([^）)]*)[）)]\s*$/);
    if (pm && !AMOUNT_LIKE_RE.test(pm[2])) return { name: tidy(pm[1].trim()), amount: '' };
    return { name: tidy(raw), amount: '' };
}

function stepMinutes(text) {
    let mins = 0;
    let m = /(\d+(?:\.\d+)?)\s*个?小时/.exec(text);
    if (m) mins += Math.round(Number(m[1]) * 60);
    if ((m = /(\d+)\s*分钟/.exec(text))) {
        mins += Number(m[1]);
    } else if (/半小时/.test(text)) {
        mins += 30;
    }
    return Math.min(240, mins);
}

function looksIngredient(line) {
    if (STEP_NUM_RE.test(line) || line.length > 20) return false;
    // 带感叹/表情的话题、营销文案不当原料
    if (/[！!？?😭😋🔥👍]|#/.test(line)) return false;
    // 必须是「名称 + 用量」形态，避免一句话里夹个数字就被当原料
    const row = parseIngredient(line);
    return !!row && !!row.amount;
}

// 营销文案/感叹句（小红书标题党），不当步骤
const PROMO_RE = /(这样做|连吃|一定要|一定要试|赶紧|收藏起来|太香了|绝了|无敌|家人们|姐妹们|宝子们|😭|😋|🔥|👍|！|!)/;

function looksStep(line) {
    if (STEP_NUM_RE.test(line)) return true;
    if (PROMO_RE.test(line)) return false;
    // 散文式步骤句：以句号/感叹号收尾的完整句子
    if (/[。！]/.test(line) && line.length >= 10) return true;
    return VERB_RE.test(line) && line.length >= 6;
}

function guessCategory(name, stepsText) {
    const n = String(name || '');
    const s = String(stepsText || '').slice(0, 80);
    const pick = (t) => {
        if (/汤|羹|盅/.test(t)) return '汤';
        if (/虾|鱼|蟹|肉|排骨|鸡|鸭|牛|羊|蛋|蹄|翅|贝|鲍|海参|火腿|培根|腊肉|腊肠|猪|骨|肝|腰|肚|丸/.test(t)) return '荤菜';
        if (/饭|面|粥|包|饺|饼|馒头|米线|意面|披萨|粽子|汤圆|烙|卷饼|粉/.test(t)) return '主食';
        return '';
    };
    // 菜名优先：步骤里「两面各划一刀」这类描述容易误判成主食
    return pick(n) || pick(s);
}

// ---------- 主入口 ----------

function bucketOfHeader(word) {
    for (const h of HEADERS) {
        if (h.re.test(word)) return h.bucket;
    }
    return '';
}

// 行内标题 + 内容：「小贴士：蒸8分钟刚好」「主料：鲈鱼 1条」
const INLINE_HEAD_RE = /^(主料|辅料|调料|调味料|用料|食材|材料|原料|做法步骤|烹饪步骤|制作步骤|做法|步骤|小贴士|贴士|小窍门|窍门|小提示|温馨提示|注意事项|注意)\s*[：:]\s*(.+)$/;

// 粘贴/OCR 文本里的页面噪音：#话题#、点赞收藏数、纯 emoji、无文字行
function isNoise(line) {
    const s = String(line || '').trim();
    if (!s) return true;
    if (/^#/.test(s) && s.replace(/#[^\s#]+/g, '').trim() === '') return true;
    if (s.length <= 30 && /(点赞|收藏|评论|关注|粉丝|浏览|转发|分享)\s*[:：]?\s*\d+(?:\.\d+)?\s*[万wW]?/.test(s)) return true;
    if (!/[\u4e00-\u9fa5A-Za-z0-9]/.test(s)) return true;
    return false;
}

function parseRecipeText(rawText) {
    const lines = String(rawText || '')
        .split(/\r?\n/)
        .map(normalizeLine)
        .map(stripBullet) // 「- 主料：…」「• 做法：…」这类 bullet 前缀统一剥掉
        .filter(Boolean)
        .filter((l) => !isNoise(l));

    const buckets = { other: [], main: [], aux: [], sauce: [], steps: [], tips: [] };
    let current = 'other';

    for (const line of lines) {
        // 行内标题优先：「主料：鲈鱼 1条」「小贴士：蒸8分钟刚好」
        const inl = line.match(INLINE_HEAD_RE);
        if (inl) {
            const bucket = bucketOfHeader(inl[1]);
            if (bucket) {
                current = bucket;
                const rest = normalizeLine(inl[2]);
                if (rest && !isNoise(rest)) buckets[bucket].push(rest);
                continue;
            }
        }
        // 编号行（「1. 食材准备」「第一步：处理鲈鱼」）→ 进入步骤区；
        // 剩余内容只是分区小标题（短、无时长、无动词）则不落步骤
        if (STEP_NUM_RE.test(line)) {
            current = 'steps';
            const rest = stripStepNum(line);
            // 「第X步：」基本是分区标题，去括号后 ≤6 字直接丢；普通编号保守判断
            const bare = rest.replace(/[（(][^）)]*[）)]/g, '').trim();
            const isStepHeader = /^第\s*[\d一二三四五六七八九十]{1,3}\s*步/.test(line);
            const isHeader = isStepHeader
                ? bare.length <= 6 && !stepMinutes(bare)
                : rest.length <= 10 && !stepMinutes(rest) && !VERB_RE.test(rest) && !/[。！]/.test(rest);
            if (!isHeader && rest.length >= 4 && !isNoise(rest)) buckets.steps.push(line);
            continue;
        }
        // 短行优先按标题试
        if (line.length <= 14) {
            let matched = false;
            for (const h of HEADERS) {
                if (h.re.test(line)) {
                    current = h.bucket;
                    matched = true;
                    break;
                }
            }
            if (matched) continue;
        }
        buckets[current].push(line);
    }

    // other 桶兜底分类（无标题版式）
    let name = '';
    const pendingSteps = [];
    for (const line of buckets.other) {
        if (!name) {
            const t = extractTitle(line);
            if (t) {
                name = t;
                continue;
            }
        }
        if (looksIngredient(line)) {
            buckets.main.push(line);
        } else if (looksStep(line)) {
            pendingSteps.push(line);
        }
        // 其余（页面元素、水印等）丢弃
    }
    buckets.steps = pendingSteps.concat(buckets.steps);

    // 原料
    const ing = { main: [], aux: [], sauce: [] };
    ['main', 'aux', 'sauce'].forEach((k) => {
        buckets[k].forEach((line) => {
            // 一行挂多个原料：「大葱（切丝）、生姜（切片）、红椒」→ 逐段解析
            const segs = /[、]/.test(line) && line.length > 16 ? line.split(/[、]/) : [line];
            segs.forEach((seg) => {
                const row = parseIngredient(seg);
                if (row && row.name && row.name.length <= 20) ing[k].push(row);
            });
        });
    });

    // 步骤
    const steps = buckets.steps
        .map(stripStepNum)
        .filter((t) => t.length >= 4 && !isNoise(t) && !/#\S/.test(t))
        // 分区小标题（「食材准备」「处理鲈鱼（去腥关键）」）：短、无时长、无动词 → 丢弃
        .filter((t) => !(t.length <= 10 && !stepMinutes(t) && !VERB_RE.test(t)))
        .map((t) => ({ text: t, minutes: stepMinutes(t) }));

    const tips = buckets.tips.join(' ');

    return {
        name,
        categoryGuess: guessCategory(name, steps.map((s) => s.text).join()),
        ingredients: ing,
        steps,
        tips,
        minutesTotal: steps.reduce((a, s) => a + s.minutes, 0),
    };
}

function isEmptyRecipe(p) {
    return !p.name && p.steps.length === 0 && p.ingredients.main.length === 0;
}

// ---------- AI 视觉模型输出处理 ----------

// 从模型回复里抠出 JSON（容忍 ```json 围栏、前后废话）
function extractJson(text) {
    if (!text) return null;
    let t = String(text).trim();
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const i = t.indexOf('{');
    const j = t.lastIndexOf('}');
    if (i >= 0 && j > i) t = t.slice(i, j + 1);
    try {
        return JSON.parse(t);
    } catch (e) {
        return null;
    }
}

// AI 返回的菜谱 JSON → 白名单化、长度截断、分钟回捞
const AI_CATS = ['汤', '主食', '荤菜', '素菜', '早餐', '调料'];

function sanitizeAiRecipe(o, fallbackMinutes) {
    o = o && typeof o === 'object' ? o : {};
    const pickIng = (arr) =>
        (Array.isArray(arr) ? arr : [])
            .map((r) => ({
                name: String((r && r.name) || '').slice(0, 20).trim(),
                amount: String((r && r.amount) || '').slice(0, 24).trim(),
            }))
            .filter((r) => r.name);
    const steps = (Array.isArray(o.steps) ? o.steps : [])
        .map((s) => {
            const text = String((s && s.text) || '').trim();
            let minutes = Math.min(240, Math.round(Number(s && s.minutes) || 0));
            if (!minutes && fallbackMinutes) minutes = fallbackMinutes(text);
            return { text, minutes };
        })
        .filter((s) => s.text.length >= 4)
        .slice(0, 12);
    return {
        name: String(o.name || '').slice(0, 15).trim(),
        categoryGuess: AI_CATS.indexOf(o.categoryGuess) >= 0 ? o.categoryGuess : '',
        ingredients: {
            main: pickIng(o.ingredients && o.ingredients.main),
            aux: pickIng(o.ingredients && o.ingredients.aux),
            sauce: pickIng(o.ingredients && o.ingredients.sauce),
        },
        steps,
        tips: String(o.tips || '').slice(0, 300).trim(),
        minutesTotal: steps.reduce((a, s) => a + s.minutes, 0),
    };
}

function emptyAiRecipe() {
    return { name: '', categoryGuess: '', ingredients: { main: [], aux: [], sauce: [] }, steps: [], tips: '', minutesTotal: 0 };
}

module.exports = { parseRecipeText, isEmptyRecipe, stepMinutes, extractJson, sanitizeAiRecipe, emptyAiRecipe };
