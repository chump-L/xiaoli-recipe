const category = require('./category');
const dish = require('./dish');
const cart = require('./cart');
const want = require('./want');

// 菜单首页一次拿齐：之前 onShow 要发 3 个请求（分类 + 菜谱 + 菜篮）
async function homeBundle() {
    const [cats, brief, cartRes, wants] = await Promise.all([
        category.categoryList(),
        dish.dishBrief(),
        cart.cartGet(),
        want.wantList(),
    ]);
    return {
        categories: cats.categories,
        dishes: brief.dishes,
        cart: cartRes.items,
        wants: wants.items,
    };
}

module.exports = { homeBundle };
