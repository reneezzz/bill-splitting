// 01 首页：你现在还需要付 + 我的活动
const app = getApp();
const { convert, formatMoney, formatMulti } = require("../../utils/split.js");
const { avatarOf, myIdIn, currencyList, analyze } = require("../../utils/ui.js");

Page({
  data: {
    nav: null,
    loading: true,
    error: "",
    hc: "USD", // 首页显示用的货币，用户可以自己选
    currencies: [],
    showCurrency: false,
    estimated: false,
    debt: { total: formatMoney(0, "USD"), rows: [] },
    filter: "active",
    shown: [],
    countText: "",
    overlay: "",
    createName: "",
    createOk: false,
    createFocus: false,
    creating: false,
    kb: 0,
  },

  onLoad() {
    this.rows = [];
    this.setData({ nav: app.globalData.nav, filter: wx.getStorageSync("homeFilter") || "active" });
  },

  async onShow() {
    const user = await app.ensureUser();
    if (!user) return;
    // 弹层开着（比如正在输入活动名称）时不刷新
    if (this.data.overlay) return;
    await this.load();
  },

  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },

  async load() {
    const r = await app.api("listMine");
    if (!r.ok) {
      this.setData({ loading: false, error: r.error });
      return;
    }
    this.raw = r;
    this.render();
  },

  render() {
    const r = this.raw;
    if (!r) return;
    const user = app.globalData.user || {};
    const openid = app.globalData.openid;
    const hc = user.homeCurrency || "USD";

    const byActivity = new Map();
    for (const e of r.expenses) {
      if (!byActivity.has(e.activityId)) byActivity.set(e.activityId, []);
      byActivity.get(e.activityId).push(e);
    }

    const rows = r.activities.map((a) => {
      const expenses = byActivity.get(a._id) || [];
      const meId = myIdIn(a, openid);
      return { a, expenses, meId, ...analyze(a, expenses, meId, hc, r.rates) };
    });

    // 你现在还需要付：所有活动里我要转给别人的钱，换成首页货币加起来
    const debtRows = [];
    let total = 0;
    for (const x of rows) {
      x.owe.forEach((o, i) => {
        total += o.amount;
        const to = x.a.members.find((m) => m.id === o.to) || { id: o.to, name: "?" };
        debtRows.push({
          key: `${x.a._id}-${i}`,
          activityId: x.a._id,
          avatar: avatarOf(to, x.a.members, x.meId),
          toName: to.name,
          activityName: x.a.name,
          amount: formatMoney(o.amount, hc),
        });
      });
    }

    this.rows = rows.map((x) => this.card(x, hc));
    this.setData({
      loading: false,
      error: "",
      hc,
      currencies: currencyList(hc),
      estimated: !!r.estimated,
      debt: { total: formatMoney(total, hc), rows: debtRows },
    });
    this.applyFilter();
  },

  card(x, hc) {
    const settled = x.a.status === "settled";
    const people = `${x.a.members.length} 人`;
    const st = x.a.settlement;
    let total;
    let mine;
    let mineLabel;
    let mineClass = "";
    if (settled && st) {
      let t = 0;
      for (const [c, v] of x.byCur) t += convert(v, c, st.base, st.rates);
      let m = 0;
      for (const [c, v] of x.myShares) m += convert(v, c, st.base, st.rates);
      total = formatMoney(t, st.base);
      mineLabel = "你的分摊";
      mine = formatMoney(m, st.base);
    } else {
      total = formatMulti(x.byCur, hc);
      mineLabel = x.net > 0 ? "你应收" : "你的暂计";
      mine = formatMoney(Math.abs(x.net), hc);
      mineClass = x.net < 0 ? "orange" : x.net > 0 ? "green-dark" : "";
    }
    return {
      id: x.a._id,
      settled,
      name: x.a.name,
      sub: settled ? `${people} · 已封存` : `${people} · ${x.expenses.length} 笔支出`,
      total,
      mineLabel,
      mine,
      mineClass,
    };
  },

  applyFilter() {
    const f = this.data.filter;
    const shown = this.rows.filter((x) => (f === "settled" ? x.settled : !x.settled));
    this.setData({ shown, countText: f === "settled" ? `${shown.length} 个已结算` : `${shown.length} 个进行中` });
  },

  setFilter(e) {
    const f = e.currentTarget.dataset.f;
    wx.setStorageSync("homeFilter", f);
    this.setData({ filter: f });
    this.applyFilter();
  },

  // ---------- 首页货币 ----------
  toggleCurrency() {
    this.setData({ showCurrency: !this.data.showCurrency });
  },
  async pickCurrency(e) {
    const code = e.currentTarget.dataset.code;
    this.setData({ showCurrency: false });
    if (code === this.data.hc) return;
    const user = app.globalData.user || {};
    app.globalData.user = { ...user, homeCurrency: code };
    this.render();
    const r = await app.api("setProfile", { homeCurrency: code });
    if (!r.ok) {
      app.globalData.user = user;
      this.render();
      wx.showToast({ title: r.error, icon: "none" });
      return;
    }
    app.globalData.user = r.user;
  },

  openActivity(e) {
    wx.navigateTo({ url: `/pages/activity/activity?id=${e.currentTarget.dataset.id}` });
  },

  // ---------- 弹层 ----------
  noop() {},
  openChoose() {
    this.setData({ overlay: "choose", showCurrency: false });
  },
  closeOverlay() {
    this.setData({ overlay: "", kb: 0, createName: "", createOk: false });
  },
  goJoin() {
    this.closeOverlay();
    wx.navigateTo({ url: "/pages/join/join" });
  },
  openCreate() {
    this.setData({ overlay: "create", createName: "", createOk: false });
  },
  onCreateInput(e) {
    const v = e.detail.value;
    this.setData({ createName: v, createOk: !!v.trim() });
  },
  onCreateFocus() {
    this.setData({ createFocus: true });
  },
  onCreateBlur() {
    this.setData({ createFocus: false });
  },
  onKeyboard(e) {
    this.setData({ kb: e.detail.height || 0 });
  },

  async createActivity() {
    const name = this.data.createName.trim();
    if (!name || this.data.creating) return;
    this.setData({ creating: true });
    const r = await app.api("create", { name });
    this.setData({ creating: false });
    if (!r.ok) {
      wx.showToast({ title: r.error, icon: "none", duration: 3000 });
      return;
    }
    this.closeOverlay();
    wx.navigateTo({ url: `/pages/activity/activity?id=${r.activity._id}` });
  },

  onShareAppMessage() {
    return { title: "分摊小本：和朋友一起记账、算清谁该付谁", path: "/pages/index/index" };
  },
});
