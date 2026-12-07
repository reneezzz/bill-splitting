// 00 设置名字：第一次打开时填，之后活动里大家看到的就是这个名字
const app = getApp();

Page({
  data: { nav: null, name: "", hasName: false, focused: false, saving: false },

  onLoad(query) {
    this.back = query.back ? decodeURIComponent(query.back) : "";
    const user = app.globalData.user;
    const name = (user && user.name) || "";
    this.setData({ nav: app.globalData.nav, name, hasName: !!name });
  },

  onInput(e) {
    const name = String(e.detail.value || "");
    this.setData({ name, hasName: !!name.trim() });
  },
  onFocus() {
    this.setData({ focused: true });
  },
  onBlur(e) {
    const name = String(e.detail.value || "");
    this.setData({ focused: false, name, hasName: !!name.trim() });
  },

  async onSubmit(e) {
    // 选微信昵称时有的机型不触发 input 事件，所以以表单提交的值为准
    const name = String((e.detail.value && e.detail.value.name) || this.data.name || "").trim();
    if (!name) {
      wx.showToast({ title: "先填一下名字", icon: "none" });
      return;
    }
    if (this.data.saving) return;
    this.setData({ saving: true });
    const r = await app.api("setProfile", { name });
    this.setData({ saving: false });
    if (!r.ok) {
      wx.showToast({ title: r.error, icon: "none", duration: 3000 });
      return;
    }
    app.globalData.user = r.user;
    if (this.back) wx.redirectTo({ url: this.back });
    else wx.reLaunch({ url: "/pages/index/index" });
  },
});
