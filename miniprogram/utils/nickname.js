/**
 * 昵称解析 —— 之前 6 个页面各写一遍，改一处就够。
 */
function nickMap(members) {
    const map = {};
    (members || []).forEach((m) => {
        if (m && m.openid) map[m.openid] = m.nickname || '家人';
    });
    return map;
}

function nameOf(openid, members) {
    const hit = (members || []).find((m) => m.openid === openid);
    return hit ? hit.nickname || '家人' : '家人';
}

function fromMap(map, openid) {
    return (map && map[openid]) || '家人';
}

module.exports = { nickMap, nameOf, fromMap };
