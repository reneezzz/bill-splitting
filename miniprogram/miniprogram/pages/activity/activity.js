// 02 活动详情：成员、支出、记一笔、结算；不是成员时先加入
const app = getApp();
const {
  CURRENCIES,
  splitEvenly,
  shareOf,
  convert,
  parseAmount,
  formatMoney,
  formatMulti,
} = require("../../utils/split.js");
const { avatarOf, nameOf, currencyList, rateNote } = require("../../utils/ui.js");

// 正在输入时不自动刷新，免得打断
const INPUT_OVERLAYS = ["expense", "manual"];

Page({
  data: {
    nav: null,
    loading: true,
    error: "",
    isMember: false,
    v: null, // 成员看到的活动详情
    j: null, // 不是成员时的加入界面
    overlay: "",
    kb: 0,
    copied: false,
    manualName: "",
    manualOk: false,
    f: null, // 记一笔表单
    del: null,
    showDisp: false,
    busy: false,
  },

  onLoad(query) {
    this.id = query.id || "";
    this.display = this.id ? wx.getStorageSync(`display:${this.id}`) || null : null;
    this.setData({ nav: app.globalData.nav });
  },

  async onShow() {
    if (!this.id) {
      this.setData({ loading: false, error: "链接不完整，找不到这个活动" });
      return;
    }
    const user = await app.ensureUser({ redirectBack: `/pages/activity/activity?id=${this.id}` });
    if (!user) return;
    if (INPUT_OVERLAYS.includes(this.data.overlay)) return;
    await this.load();
  },

  async onPullDownRefresh() {
    if (!INPUT_OVERLAYS.includes(this.data.overlay)) await this.load();
    wx.stopPullDownRefresh();
  },

  async load() {
    const r = await app.api("get", { id: this.id });
    if (!r.ok) {
      this.setData({ loading: false, error: r.error });
      return;
    }
    this.activity = r.activity;
    // 新的在前；同一时间的按记录顺序倒过来
    this.expenses = (r.expenses || [])
      .slice()
      .reverse()
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    this.meId = r.myMemberId;
    this.render();
  },

  goBack() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: "/pages/index/index" });
  },

  // ================= 画面数据 =================

  render() {
    const a = this.activity;
    if (!a) return;
    if (!this.meId) {
      this.renderJoin();
      return;
    }
    const members = a.members;
    const meId = this.meId;
    const expenses = this.expenses;
    const settled = a.status === "settled";

    const byCur = new Map();
    const mine = new Map();
    for (const e of expenses) {
      byCur.set(e.currency, (byCur.get(e.currency) || 0) + e.amountCents);
      const s = shareOf(e, meId);
      if (s) mine.set(e.currency, (mine.get(e.currency) || 0) + s);
    }
    const firstCur = byCur.size ? Array.from(byCur.keys())[0] : (app.globalData.user || {}).homeCurrency || "USD";

    const v = {
      name: a.name,
      settled,
      code: a.code,
      count: expenses.length,
      multi: byCur.size > 1,
      total: formatMulti(byCur, firstCur),
      mine: formatMulti(mine, firstCur),
      avatars: members
        .slice()
        .sort((x, y) => (x.id === meId ? -1 : y.id === meId ? 1 : 0))
        .map((m) => avatarOf(m, members, meId)),
      expenses: expenses.map((e) => {
        const n = new Set(e.participantIds).size;
        return {
          id: e._id,
          title: e.title,
          sub: `${nameOf(e.payerId, members, meId)} 垫付 · ${n} 人均分`,
          amount: formatMoney(e.amountCents, e.currency),
          mineText: e.participantIds.includes(meId) ? `你分摊 ${formatMoney(shareOf(e, meId), e.currency)}` : "你不分摊",
        };
      }),
    };

    if (settled) {
      const st = a.settlement;
      if (st) {
        const disp = this.display && st.rates[this.display] ? this.display : st.base;
        let total = 0;
        for (const [c, amt] of byCur) total += convert(amt, c, disp, st.rates);
        v.status = `已封存 · ${members.length} 人 · 总支出 ${formatMoney(total, disp)}`;
        v.st = {
          disp,
          list: currencyList(disp),
          rateNote: rateNote(st, disp),
          transfers: st.transfers.map((t, i) => ({
            index: i,
            from: nameOf(t.from, members, meId),
            to: nameOf(t.to, members, meId),
            amount: formatMoney(convert(t.amount, st.base, disp, st.rates), disp),
            paid: !!t.paid,
          })),
        };
      } else {
        v.status = `已封存 · ${members.length} 人 · 总支出 ${formatMulti(byCur)}`;
        v.st = null;
      }
    } else {
      v.status = `${members.length} 人参与`;
    }

    this.setData({ loading: false, error: "", isMember: true, v, j: null });
  },

  renderJoin() {
    const a = this.activity;
    const user = app.globalData.user || {};
    const unclaimed = a.members.filter((m) => !m.openid).map((m) => ({ id: m.id, name: m.name, same: m.name === user.name }));
    // 和自己同名的放最前面
    unclaimed.sort((x, y) => (y.same ? 1 : 0) - (x.same ? 1 : 0));
    this.setData({
      loading: false,
      error: "",
      isMember: false,
      v: null,
      j: {
        name: a.name,
        settled: a.status === "settled",
        status: a.status === "settled" ? `已封存 · ${a.members.length} 人` : `${a.members.length} 人参与`,
        avatars: a.members.map((m) => avatarOf(m, a.members, null)),
        unclaimed,
        myName: user.name || "",
        canNew: a.status !== "settled" && !a.members.some((m) => m.name === user.name),
      },
    });
  },

  async joinAs(e) {
    if (this.data.busy) return;
    const claimMemberId = e.currentTarget.dataset.id || undefined;
    this.setData({ busy: true });
    const r = await app.api("join", { id: this.id, claimMemberId });
    this.setData({ busy: false });
    if (!r.ok) {
      wx.showToast({ title: r.error, icon: "none", duration: 3000 });
      await this.load();
      return;
    }
    wx.showToast({ title: "已加入", icon: "success" });
    await this.load();
  },

  // ================= 弹层 =================

  noop() {},
  closeOverlay() {
    this.setData({ overlay: "", kb: 0, copied: false, del: null });
  },
  onKeyboard(e) {
    this.setData({ kb: e.detail.height || 0 });
  },

  // 12 添加成员：选择方式
  openAddMember() {
    this.setData({ overlay: "add" });
  },
  // 09 邀请朋友：邀请码 + 分享
  openInvite() {
    this.setData({ overlay: "invite", copied: false });
  },
  copyCode() {
    wx.setClipboardData({
      data: this.activity.code,
      success: () => this.setData({ copied: true }),
    });
  },

  // 10 手动添加
  openManual() {
    this.setData({ overlay: "manual", manualName: "", manualOk: false });
  },
  onManualInput(e) {
    const v = e.detail.value;
    this.setData({ manualName: v, manualOk: !!v.trim() });
  },
  async addManual() {
    const name = this.data.manualName.trim();
    if (!name || this.data.busy) return;
    if (this.activity.members.some((m) => m.name === name)) {
      wx.showToast({ title: "已经有同名的人了，换个名字吧", icon: "none" });
      return;
    }
    this.setData({ busy: true });
    const r = await app.api("addMember", { id: this.id, name });
    this.setData({ busy: false });
    if (!r.ok) {
      wx.showToast({ title: r.error, icon: "none", duration: 3000 });
      return;
    }
    this.closeOverlay();
    await this.load();
  },

  // ---------- 04 记一笔 ----------
  openExpense() {
    const members = this.activity.members;
    const meId = this.meId;
    const ordered = members.slice().sort((x, y) => (x.id === meId ? -1 : y.id === meId ? 1 : 0));
    // 默认货币：这个活动最近一笔账的货币；还没有账就用首页的货币
    const latest = this.expenses[0];
    const currency = (latest && latest.currency) || (app.globalData.user || {}).homeCurrency || "USD";
    this.ordered = ordered;
    this.selected = new Set(); // 谁需要分摊：默认一个都不选
    this.setData({
      overlay: "expense",
      f: {
        amount: "",
        title: "",
        payerIndex: 0,
        payerNames: ordered.map((m) => (m.id === meId ? "你" : m.name)),
        showCur: false,
        amountFocus: true,
        titleFocus: false,
        ...this.currencyFields(currency),
        chips: [],
        preview: "",
        canSubmit: false,
      },
    });
    this.refreshForm();
  },

  currencyFields(currency) {
    const c = CURRENCIES[currency];
    return {
      currency,
      symbol: c.symbol,
      placeholder: c.decimals ? "0." + "0".repeat(c.decimals) : "0",
      inputType: c.decimals ? "digit" : "number",
      curList: currencyList(currency),
    };
  },

  refreshForm() {
    const f = this.data.f;
    const n = this.selected.size;
    const chips = this.ordered.map((m) => ({ id: m.id, name: m.id === this.meId ? "你" : m.name, on: this.selected.has(m.id) }));
    const amount = parseAmount(f.amount, f.currency);
    let preview = "";
    // 选了人、填了金额才显示「均分 · 每人 $X」
    if (n && amount) {
      const shares = splitEvenly(amount, n);
      const even = shares.every((x) => x === shares[0]);
      preview = `均分 · 每人 ${even ? "" : "约 "}${formatMoney(shares[n - 1], f.currency)}`;
    }
    this.setData({ "f.chips": chips, "f.preview": preview, "f.canSubmit": n > 0 });
  },

  onAmount(e) {
    this.setData({ "f.amount": e.detail.value });
    this.refreshForm();
  },
  onTitle(e) {
    this.setData({ "f.title": e.detail.value });
  },
  onPayer(e) {
    this.setData({ "f.payerIndex": Number(e.detail.value) });
  },
  toggleChip(e) {
    const id = e.currentTarget.dataset.id;
    if (this.selected.has(id)) this.selected.delete(id);
    else this.selected.add(id);
    this.refreshForm();
  },
  toggleExpenseCurrency() {
    this.setData({ "f.showCur": !this.data.f.showCur });
  },
  pickExpenseCurrency(e) {
    const code = e.currentTarget.dataset.code;
    const fields = this.currencyFields(code);
    const data = { "f.showCur": false };
    Object.keys(fields).forEach((k) => (data[`f.${k}`] = fields[k]));
    this.setData(data);
    this.refreshForm();
  },
  focusTitle() {
    this.setData({ "f.titleFocus": true });
  },

  async submitExpense() {
    const f = this.data.f;
    if (this.data.busy) return;
    const amountCents = parseAmount(f.amount, f.currency);
    const title = f.title.trim();
    const payer = this.ordered[f.payerIndex];
    const participantIds = this.ordered.filter((m) => this.selected.has(m.id)).map((m) => m.id);
    const decimals = CURRENCIES[f.currency].decimals;
    if (!amountCents) {
      wx.showToast({ title: decimals ? `金额要大于 0，最多 ${decimals} 位小数` : "金额要大于 0，不用写小数", icon: "none" });
      return;
    }
    if (!title) return wx.showToast({ title: "写一下花在什么上", icon: "none" });
    if (!payer) return wx.showToast({ title: "选一下谁垫付的", icon: "none" });
    if (!participantIds.length) return wx.showToast({ title: "至少选一个人来分摊", icon: "none" });

    this.setData({ busy: true });
    const r = await app.api("addExpense", {
      id: this.id,
      title,
      amountCents,
      currency: f.currency,
      payerId: payer.id,
      participantIds,
    });
    this.setData({ busy: false });
    if (!r.ok) {
      wx.showToast({ title: r.error, icon: "none", duration: 3000 });
      return;
    }
    this.closeOverlay();
    wx.showToast({ title: "已记一笔", icon: "success" });
    await this.load();
  },

  // ---------- 11 删除确认 ----------
  confirmDelete(e) {
    const ex = this.expenses.find((x) => x._id === e.currentTarget.dataset.id);
    if (!ex) return;
    this.setData({
      overlay: "del",
      del: { id: ex._id, text: `${ex.title} · ${formatMoney(ex.amountCents, ex.currency)}` },
    });
  },
  async doDelete() {
    if (this.data.busy || !this.data.del) return;
    this.setData({ busy: true });
    const r = await app.api("deleteExpense", { expenseId: this.data.del.id });
    this.setData({ busy: false });
    if (!r.ok) {
      wx.showToast({ title: r.error, icon: "none", duration: 3000 });
      return;
    }
    this.closeOverlay();
    await this.load();
  },

  // ---------- 05 确认结算 ----------
  confirmSettle() {
    if (!this.expenses.length) {
      wx.showToast({ title: "还没有支出，不需要结算", icon: "none" });
      return;
    }
    this.setData({ overlay: "settle" });
  },
  async doSettle() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    const r = await app.api("settle", { id: this.id });
    this.setData({ busy: false });
    if (!r.ok) {
      wx.showToast({ title: r.error, icon: "none", duration: 3000 });
      return;
    }
    // 结算后先用结算货币显示
    this.display = r.settlement.base;
    wx.removeStorageSync(`display:${this.id}`);
    this.closeOverlay();
    await this.load();
  },

  // ---------- 06 结算后 ----------
  toggleDisp() {
    this.setData({ showDisp: !this.data.showDisp });
  },
  pickDisp(e) {
    this.display = e.currentTarget.dataset.code;
    wx.setStorageSync(`display:${this.id}`, this.display);
    this.setData({ showDisp: false });
    this.render();
  },
  async markPaid(e) {
    const index = Number(e.currentTarget.dataset.index);
    const paid = !e.currentTarget.dataset.paid;
    if (this.data.busy) return;
    this.setData({ busy: true });
    const r = await app.api("markPaid", { id: this.id, index, paid });
    this.setData({ busy: false });
    if (!r.ok) {
      wx.showToast({ title: r.error, icon: "none", duration: 3000 });
      return;
    }
    this.activity.settlement.transfers = r.transfers;
    this.render();
    if (paid) wx.showToast({ title: "已标记为已付", icon: "none" });
  },

  // ---------- 分享 ----------
  onShareAppMessage() {
    const name = this.activity ? this.activity.name : "";
    return {
      title: name ? `一起来记「${name}」的账` : "分摊小本",
      path: `/pages/activity/activity?id=${this.id}`,
    };
  },
});
