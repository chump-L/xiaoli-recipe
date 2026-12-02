const core = require('../core');

// 进入小程序时的身份握手。
// 前两位成员自动加入；此后必须凭邀请码，避免「谁打开小程序都能删菜谱」。
async function userEnsure(openid) {
    let user = await core.findMember(openid);
    if (!user) {
        const total = await core.db.collection('users').count();
        if (total.total < 2) {
            user = await core.createMember(openid);
        } else {
            core.fail('NEED_INVITE', '这本菜谱只有两位主人，输入邀请码加入');
        }
    }
    const members = await core.listMembers();
    return { user, members };
}

// 第三位及以后的成员：邀请码在「我的」页可见
async function userJoin(openid, data) {
    const code = core.normalizeName(data.code);
    const existing = await core.findMember(openid);
    if (existing) {
        const members = await core.listMembers();
        return { user: existing, members };
    }
    if (!/^\d{6}$/.test(code)) core.fail('INVALID', '邀请码是 6 位数字');
    const real = await core.getInviteCode();
    if (!real || real !== code) core.fail('INVALID', '邀请码不对');
    const user = await core.createMember(openid, core.normalizeName(data.nickname));
    const members = await core.listMembers();
    return { user, members, joined: true };
}

async function userUpdateNickname(openid, data) {
    const nickname = String(data.nickname || '').trim().slice(0, 20);
    await core.db.collection('users').where({ openid }).update({ data: { nickname } });
    return userEnsure(openid);
}

async function userInvite(openid) {
    const [code, members] = await Promise.all([core.getInviteCode(), core.listMembers()]);
    return { code, members };
}

module.exports = { userEnsure, userJoin, userUpdateNickname, userInvite };
