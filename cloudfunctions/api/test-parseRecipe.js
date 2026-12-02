// parseRecipe.js 本地单测
const { parseRecipeText, isEmptyRecipe, stepMinutes } = require('./parseRecipe');

let pass = 0,
    fail = 0;
function eq(actual, expect, label) {
    const a = JSON.stringify(actual),
        e = JSON.stringify(expect);
    if (a === e) {
        pass++;
        console.log('  ok', label);
    } else {
        fail++;
        console.log('  FAIL', label, '\n    got:', a, '\n    want:', e);
    }
}

// ---- 版式 A：带分区标题（小红书/下厨房典型） ----
const sampleA = [
    '红烧排骨的做法',
    '',
    '主料',
    '猪肋排 500克',
    '',
    '辅料',
    '生姜 3片',
    '大葱 2段',
    '八角 2个',
    '',
    '调料',
    '冰糖：8颗',
    '生抽 2勺',
    '老抽 1勺',
    '料酒 2勺',
    '盐 适量',
    '',
    '做法',
    '1. 排骨冷水下锅加料酒姜片，煮开撇浮沫捞出冲净沥干',
    '2、锅中少油小火下冰糖炒至枣红（炒糖色）',
    '3. 倒入排骨裹匀糖色，下葱姜八角炒香',
    '4、加热水没过排骨，小火炖40分钟',
    '5. 大火收汁至浓稠撒葱花出锅',
    '',
    '小贴士',
    '炒糖色全程小火，过了会苦；炖煮加热水肉质不柴。',
].join('\n');

console.log('版式A 带标题:');
const pA = parseRecipeText(sampleA);
eq(pA.name, '红烧排骨', 'name');
eq(pA.ingredients.main, [{ name: '猪肋排', amount: '500克' }], 'main');
eq(pA.ingredients.aux.length, 3, 'aux count');
eq(pA.ingredients.aux[0], { name: '生姜', amount: '3片' }, 'aux[0]');
eq(pA.ingredients.sauce[0], { name: '冰糖', amount: '8颗' }, 'sauce[0] 冒号分割');
eq(pA.ingredients.sauce[4], { name: '盐', amount: '适量' }, 'sauce 适量');
eq(pA.steps.length, 5, 'steps count');
eq(pA.steps[3].text, '加热水没过排骨，小火炖40分钟', 'step4 编号已剥离');
eq(pA.steps[3].minutes, 40, 'step4 分钟提取');
eq(pA.minutesTotal, 40, 'total minutes');
eq(pA.tips, '炒糖色全程小火，过了会苦；炖煮加热水肉质不柴。', 'tips');
eq(pA.categoryGuess, '荤菜', 'category guess');
eq(isEmptyRecipe(pA), false, 'not empty');

// ---- 版式 B：无标题流水账（随手截的菜谱图） ----
const sampleB = [
    '油焖大虾',
    '鲜大虾 12只',
    '葱花 2根的量',
    '姜片 4片',
    '番茄酱 1勺',
    '生抽 2勺',
    '白糖 1勺',
    '1、大虾剪去虾须虾枪，开背挑出虾线',
    '2、热锅多油煎虾至变红，压虾头逼出虾油',
    '3、下葱姜蒜爆香，加番茄酱生抽白糖和半碗清水',
    '4、盖盖小火焖3分钟',
    '5、大火收汁装盘',
].join('\n');

console.log('版式B 无标题:');
const pB = parseRecipeText(sampleB);
eq(pB.name, '油焖大虾', 'name');
eq(pB.ingredients.main.length, 6, 'ingredients all in main');
eq(pB.steps.length, 5, 'steps count');
eq(pB.steps[0].text, '大虾剪去虾须虾枪，开背挑出虾线', 'step 编号剥离');
eq(pB.steps[3].minutes, 3, 'step minutes');
eq(pB.categoryGuess, '荤菜', 'category');

// ---- 边界 ----
console.log('边界:');
eq(stepMinutes('腌制半小时'), 30, '半小时=30');
eq(stepMinutes('煮1小时后小火炖10分钟'), 70, '小时+分钟');
eq(stepMinutes('翻炒均匀'), 0, '无时长=0');
const pE = parseRecipeText('');
eq(isEmptyRecipe(pE), true, '空文本 empty');
const pC = parseRecipeText('123456789012345678901234567890 一段无意义长文本');
eq(isEmptyRecipe(pC), true, '无菜谱内容 empty');
const pTitle = parseRecipeText('西红柿鸡蛋汤的做法\n鸡蛋 2个\n西红柿 2个\n水 500毫升\n1、西红柿切块\n2、水烧开下西红柿\n3、淋入蛋液煮1分钟');
eq(pTitle.name, '西红柿鸡蛋汤', 'title 剥离「的做法」');
eq(pTitle.categoryGuess, '汤', 'category 汤');

// ---- AI 视觉模型输出处理 ----
console.log('AI 输出处理:');
const { extractJson, sanitizeAiRecipe, emptyAiRecipe } = require('./parseRecipe');

const aiRaw1 = [
    '好的，这是提取的JSON：',
    '```json',
    JSON.stringify({
        name: '清蒸鲈鱼',
        categoryGuess: '汤',
        ingredients: {
            main: [{ name: '鲜活鲈鱼', amount: '1条' }],
            aux: [{ name: '去腥三件套', amount: '姜片、葱段、料酒' }, { name: '香菜', amount: '少许' }, { name: '洋葱', amount: '适量' }],
            sauce: [{ name: '蒸鱼豉油', amount: '2勺' }, { name: '白糖', amount: '半勺' }, { name: '食用油', amount: '一勺' }],
        },
        steps: [
            { text: '鲈鱼改刀后用盐水+姜片+葱段泡10分钟，水开上锅蒸7分钟，蒸好立刻倒掉腥水', minutes: 10 },
            { text: '热锅下油，放香菜洋葱葱段爆香，加小半碗清水+2勺蒸鱼豉油+半勺白糖煮开，过滤掉残渣', minutes: 0 },
            { text: '蒸好的鱼铺上葱丝，浇一勺热油激出香味，再淋上煮好的料汁', minutes: 0 },
        ],
        tips: '料汁里的洋葱和香菜是关键；蒸好的腥水一定要倒掉，不然会腥到哭',
    }),
    '```',
    '希望对你有帮助！',
].join('\n');

const j1 = extractJson(aiRaw1);
eq(j1 && j1.name, '清蒸鲈鱼', 'extractJson 剥围栏和废话');
const s1 = sanitizeAiRecipe(j1, stepMinutes);
eq(s1.name, '清蒸鲈鱼', 'sanitize name');
eq(s1.steps[0].minutes, 10, 'sanitize minutes');
eq(s1.steps[1].minutes, 0, 'sanitize 无时长=0');
eq(s1.steps.length, 3, 'sanitize steps');
eq(s1.categoryGuess, '汤', 'sanitize category');
eq(s1.minutesTotal, 10, 'total minutes');
eq(s1.tips.length > 0, true, 'tips kept');

// AI 漏报 minutes 时从文本回捞
const s2 = sanitizeAiRecipe({ steps: [{ text: '小火焖3分钟' }] }, stepMinutes);
eq(s2.steps[0].minutes, 3, 'minutes 回捞');
// 越界值收敛
const s3 = sanitizeAiRecipe({ steps: [{ text: 'x', minutes: 999 }], categoryGuess: '黑暗料理', name: 'a'.repeat(99) }, stepMinutes);
eq(s3.steps.length, 0, '过短步骤被过滤');
eq(s3.categoryGuess, '', '非法分类丢弃');
eq(s3.name.length, 15, 'name 截断到 15');
// 垃圾回复
eq(extractJson('今天天气不错'), null, '无JSON→null');
eq(extractJson(''), null, '空串→null');
eq(sanitizeAiRecipe(null, stepMinutes), emptyAiRecipe(), 'null→空菜谱');
eq(isEmptyRecipe(emptyAiRecipe()), true, '空菜谱判定');

console.log('\n====', pass, 'passed,', fail, 'failed ====');
process.exit(fail ? 1 : 0);
