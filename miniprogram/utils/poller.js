/**
 * 轻量前台轮询：页面 onShow 启动，onHide / onUnload 停止。
 * 不用数据库 watch，是因为本项目所有集合都是「只有云函数能读写」，
 * 开 watch 要放开客户端读权限，安全模型会被破坏。
 */
function createPoller(task, intervalMs) {
    let timer = null;
    let running = false;

    const tick = async () => {
        if (running) return;
        running = true;
        try {
            await task();
        } catch (e) {
            // 网络抖动不打扰用户，下一轮再说
        } finally {
            running = false;
        }
    };

    return {
        start() {
            this.stop();
            timer = setInterval(tick, intervalMs || 20000);
        },
        stop() {
            if (timer) {
                clearInterval(timer);
                timer = null;
            }
        },
        tick,
    };
}

module.exports = { createPoller };
