// 分摊小本
App({
  globalData: {
    user: null, // { _id: openid, name, homeCurrency }
    openid: null,
    nav: null, // 顶部安全区：状态栏高度、和胶囊按钮对齐的标题栏高度
  },

  onLaunch() {
    if (!wx.cloud) {
      wx.showModal({ title: "微信版本太旧", content: "请升级微信后再打开", showCancel: false });
      return;
    }
    // 不写 env 就用默认（第一个）云开发环境
    wx.cloud.init({ traceUser: true });
    this.globalData.nav = this.computeNav();
    this.checkUpdate();
  },

  computeNav() {
    const win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const statusBar = win.statusBarHeight || 20;
    let navHeight = 44;
    let capsuleLeft = win.windowWidth - 95;
    try {
      const menu = wx.getMenuButtonBoundingClientRect();
      if (menu && menu.height) {
        navHeight = (menu.top - statusBar) * 2 + menu.height;
        capsuleLeft = menu.left;
      }
    } catch (e) {
      /* 拿不到就用默认值 */
    }
    return { statusBar, navHeight, top: statusBar + navHeight, capsuleSpace: win.windowWidth - capsuleLeft };
  },

  // 有新版本时提示重启
  checkUpdate() {
    if (!wx.getUpdateManager) return;
    const um = wx.getUpdateManager();
    um.onUpdateReady(() => {
      wx.showModal({
        title: "有新版本",
        content: "新版本已经准备好，重启一下就能用上",
        confirmText: "重启",
        success: (res) => res.confirm && um.applyUpdate(),
      });
    });
  },

  // 调用云函数；出错时返回 { ok: false, error }
  async api(action, data = {}) {
    try {
      const res = await wx.cloud.callFunction({ name: "api", data: { action, ...data } });
      return res.result || { ok: false, error: "没有返回结果" };
    } catch (e) {
      console.error(action, e);
      const msg = String((e && e.errMsg) || e);
      if (/FunctionName|function not found|-501000/i.test(msg)) {
        return { ok: false, error: "云函数还没部署，请在开发者工具里上传并部署 api" };
      }
      if (/timed out|-504003|timeout/i.test(msg)) {
        return { ok: false, error: "服务器响应太慢了，请再试一次" };
      }
      if (/env|-501001|-404011/i.test(msg)) {
        return { ok: false, error: "云开发环境还没开通" };
      }
      return { ok: false, error: "网络不太好，请稍后再试" };
    }
  },

  // 确认已登录且填过名字；没填名字就去「你的名字」页
  async ensureUser({ redirectBack } = {}) {
    const g = this.globalData;
    if (g.user && g.user.name && g.openid) return g.user;
    const r = await this.api("login");
    if (!r.ok) {
      wx.showToast({ title: r.error, icon: "none", duration: 3000 });
      return null;
    }
    this.globalData.openid = r.openid;
    this.globalData.user = r.user;
    if (!r.user || !r.user.name) {
      const back = redirectBack ? `?back=${encodeURIComponent(redirectBack)}` : "";
      wx.redirectTo({ url: `/pages/name/name${back}` });
      return null;
    }
    return r.user;
  },
});
