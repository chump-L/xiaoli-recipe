/**
 * 用量解析：「300g」「2个」「半根」「1/2 勺」→ { value, unit }
 * 只做能确定的事：解析不出数字就返回 null，让调用方按「适量/少许」处理。
 */

// 量词归一：同一个意思的写法统一成一个，合并清单时才能加在一起
const UNIT_ALIAS = {
    g: '克',
    克: '克',
    千克: '千克',
    kg: '千克',
    公斤: '千克',
    ml: '毫升',
    毫升: '毫升',
    l: '升',
    升: '升',
    斤: '斤',
    两: '两',
    个: '个',
    只: '只',
    条: '条',
    根: '根',
    片: '片',
    块: '块',
    颗: '颗',
    粒: '粒',
    瓣: '瓣',
    头: '头',
    把: '把',
    束: '束',
    勺: '勺',
    大勺: '汤匙',
    汤匙: '汤匙',
    小勺: '茶匙',
    茶匙: '茶匙',
    杯: '杯',
    碗: '碗',
    盒: '盒',
    袋: '袋',
    包: '包',
    张: '张',
    份: '份',
    滴: '滴',
    撮: '撮',
};

const CN_NUM = {
    零: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
};

function hasDigit(s) {
    return /[0-9０-９]/.test(s);
}

function canonUnit(rest) {
    let u = String(rest || '')
        .replace(/[（(][^）)]*[）)]/g, '') // 去括注：1个（中等）
        .replace(/^(约|大约|大概)/, '')
        .replace(/(左右|上下|以内)$/, '')
        .trim()
        .toLowerCase();
    if (!u) return '';
    if (UNIT_ALIAS[u]) return UNIT_ALIAS[u];
    // 认不出但很短（≤2 字）就当量词用，别硬拆
    return u.length <= 2 ? u : '';
}

/**
 * @returns {{value:number, unit:string}|null}
 */
function parseAmount(raw) {
    const s = String(raw === null || raw === undefined ? '' : raw)
        .replace(/\s+/g, '')
        .trim();
    if (!s) return null;

    // 1/2 → 0.5
    let m = /^(\d+)\/(\d+)(.*)$/.exec(s);
    if (m && Number(m[2]) > 0) {
        if (hasDigit(m[3])) return null;
        return { value: Number(m[1]) / Number(m[2]), unit: canonUnit(m[3]) };
    }

    // 2 / 2.5 / 300
    m = /^(\d+(?:\.\d+)?)(.*)$/.exec(s);
    if (m) {
        // 「1条约500g」「2-3个」这类含糊值不硬算，留给文本展示
        if (hasDigit(m[2]) || /^[-~～至到]/.test(m[2])) return null;
        return { value: Number(m[1]), unit: canonUnit(m[2]) };
    }

    // 半根 / 半个
    m = /^半(.*)$/.exec(s);
    if (m && !hasDigit(m[1])) return { value: 0.5, unit: canonUnit(m[1]) };

    // 一条 / 两个 / 三片（「十几个」这类模糊值不算）
    m = /^([零一二两三四五六七八九十])(.*)$/.exec(s);
    if (m && CN_NUM[m[1]] !== undefined && !hasDigit(m[2]) && !/^(几|多|余)/.test(m[2])) {
        return { value: CN_NUM[m[1]], unit: canonUnit(m[2]) };
    }
    return null;
}

// 格式化回显示
function formatAmount(value, unit) {
    if (!value) return '';
    const v = Math.round(value * 100) / 100;
    return String(v) + (unit || '');
}

module.exports = { parseAmount, canonUnit, formatAmount, UNIT_ALIAS };
