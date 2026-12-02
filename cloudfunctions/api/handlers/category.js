const core = require('../core');

async function categoryList() {
    const res = await core.db.collection('categories').orderBy('order', 'asc').limit(50).get();
    return { categories: res.data };
}

async function categoryCreate(openid, data) {
    const name = core.normalizeName(data.name);
    if (!name) core.fail('INVALID', '分类名不能为空');
    if (name.length > 6) core.fail('INVALID', '分类名最多 6 个字');
    const all = await core.fetchAll('categories', { orderBy: 'order', order: 'asc' });
    // 归一化后比对：「家常菜」和「家常」、「家常 菜」都算同一个
    const key = core.catKey(name);
    const hit = all.find((c) => core.catKey(c.name) === key);
    if (hit) {
        // 不报错，把已有分类回给前端提示，避免用户以为没加上又重复点
        return { categories: all, duplicate: true, existing: hit.name };
    }
    await core.db.collection('categories').add({ data: { name, order: all.length + 1 } });
    const categories = await core.fetchAll('categories', { orderBy: 'order', order: 'asc' });
    return { categories, duplicate: false };
}

// 删分类前先看有没有菜谱在用：删掉会让这些菜变成「孤儿分类」，菜单左栏点不到
async function categoryDelete(openid, data) {
    const cats = await core.fetchAll('categories', {});
    const target = cats.find((c) => c._id === data._id);
    if (!target) core.fail('INVALID_ID', '分类不存在');
    const dishes = await core.fetchAll('dishes', { where: { category: target.name } });
    if (dishes.length > 0) {
        core.fail(
            'IN_USE',
            '还有 ' + dishes.length + ' 道菜在这个分类里，先把它们改成别的分类再删'
        );
    }
    await core.db.collection('categories').doc(data._id).remove();
    return categoryList();
}

module.exports = { categoryList, categoryCreate, categoryDelete };
