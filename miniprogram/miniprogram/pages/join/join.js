// 08 加入活动：输入 4 位邀请码
const app = getApp();

Page({
  data: { nav: null, code: "", cells: ["", "", "", ""], cursor: 0, focus: true, focused: false, busy: false },

  onLoad() {
    this.setData({ nav: app.globalData.nav });
  },

  async onShow() {
    await app.ensureUser({ redirectBack: "/pages/join/join" });
  },

  goBack() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: "/pages/index/index" });
  },

  focusInput() {
    this.setData({ focus: false }, () => this.setData({ focus: true }));
  },
  onFocus() {
    this.setData({ focused: true });
  },
  onBlur() {
    this.setData({ focused: false, focus: false });
  },

  onInput(e) {
    // 只留字母和数字，统一大写
    const code = String(e.detail.value || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 4);
    const cells = [0, 1, 2, 3].map((i) => code[i] || "");
    this.setData({ code, cells, cursor: Math.min(code.length, 3) });
    return code;
  },

  async join() {
    const code = this.data.code;
    if (code.length !== 4 || this.data.busy) return;
    this.setData({ busy: true });
    const r = await app.api("findByCode", { code });
    this.setData({ busy: false });
    if (!r.ok) {
      wx.showToast({ title: r.error, icon: "none", duration: 2500 });
      return;
    }
    // 活动页会让你选择「我是谁」再加入
    wx.redirectTo({ url: `/pages/activity/activity?id=${r.id}` });
  },
});
