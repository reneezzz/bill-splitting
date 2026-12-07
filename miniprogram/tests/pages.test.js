// 用假的 wx / getApp / Page 把页面代码跑一遍：
// 起名 → 首页 → 新建活动 → 记账（两种货币）→ 朋友用邀请码加入并认领 → 结算 → 换显示货币 → 标记已付
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createLogic } = require("../cloudfunctions/api/logic.js");
const { createMockDb } = require("./mockdb.js");

const RATES = { USD: 1, EUR: 0.923, GBP: 0.77, KRW: 1318, JPY: 160.8, CNY: 6.66, TWD: 33, HKD: 7.84 };
const ROOT = path.join(__dirname, "../miniprogram");

function setPath(obj, key, value) {
  const keys = key.replace(/\[(\d+)\]/g, ".$1").split(".");
  let t = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    if (t[keys[i]] == null) t[keys[i]] = {};
    t = t[keys[i]];
  }
  t[keys[keys.length - 1]] = value;
}

// 一个用户的一台手机
function phone(handle, openid) {
  const log = { toasts: [], nav: [], clipboard: null };
  const storage = new Map();
  let appDef;
  let pageDef;
  global.wx = {
    cloud: {
      init() {},
      callFunction: async ({ data }) => ({ result: JSON.parse(JSON.stringify(await handle({ openid }, data))) }),
    },
    getWindowInfo: () => ({ statusBarHeight: 47, windowWidth: 390 }),
    getMenuButtonBoundingClientRect: () => ({ top: 51, height: 32, left: 296 }),
    getUpdateManager: () => ({ onUpdateReady() {} }),
    showToast: (o) => log.toasts.push(o.title),
    showModal() {},
    navigateTo: (o) => log.nav.push(o.url),
    redirectTo: (o) => log.nav.push(o.url),
    reLaunch: (o) => log.nav.push(o.url),
    navigateBack() {},
    stopPullDownRefresh() {},
    setClipboardData: (o) => {
      log.clipboard = o.data;
      o.success && o.success();
    },
    getStorageSync: (k) => (storage.has(k) ? storage.get(k) : ""),
    setStorageSync: (k, v) => storage.set(k, v),
    removeStorageSync: (k) => storage.delete(k),
  };
  global.App = (def) => (appDef = def);
  global.Page = (def) => (pageDef = def);
  for (const k of Object.keys(require.cache)) if (k.startsWith(ROOT)) delete require.cache[k];
  require(path.join(ROOT, "app.js"));
  const app = appDef;
  app.onLaunch();
  global.getApp = () => app;

  function open(name, query = {}) {
    global.getApp = () => app;
    global.wx = wxRef;
    global.Page = (def) => (pageDef = def);
    for (const k of Object.keys(require.cache)) if (k.includes(`/pages/${name}/`)) delete require.cache[k];
    require(path.join(ROOT, `pages/${name}/${name}.js`));
    const page = Object.create(pageDef);
    page.data = JSON.parse(JSON.stringify(pageDef.data));
    page.setData = function (d, cb) {
      for (const [k, v] of Object.entries(d)) setPath(this.data, k, v);
      cb && cb();
    };
    page.onLoad && page.onLoad(query);
    return page;
  }
  const wxRef = global.wx;
  const use = () => {
    global.wx = wxRef;
    global.getApp = () => app;
  };
  return { app, log, open, use, storage };
}

const ev = (dataset = {}, value) => ({ currentTarget: { dataset }, detail: { value } });

test("小程序页面完整流程", async () => {
  const db = createMockDb();
  const handle = createLogic({ db, fetchLatestRates: async () => ({ rates: RATES, estimated: false }) });

  // ---------- 我 ----------
  const me = phone(handle, "o-me");
  let home = me.open("index");
  await home.onShow();
  assert.ok(me.log.nav.pop().startsWith("/pages/name/name"), "没名字时去起名");

  const name = me.open("name");
  name.onInput({ detail: { value: "小美" } });
  assert.equal(name.data.hasName, true);
  await name.onSubmit({ detail: { value: { name: "小美" } } });
  assert.equal(me.log.nav.pop(), "/pages/index/index");

  home = me.open("index");
  await home.onShow();
  assert.equal(home.data.debt.total, "$0.00");
  assert.equal(home.data.shown.length, 0);

  home.openChoose();
  home.openCreate();
  home.onCreateInput({ detail: { value: "首尔旅行" } });
  await home.createActivity();
  const url = me.log.nav.pop();
  const id = url.split("id=")[1];
  assert.ok(id);

  let act = me.open("activity", { id });
  await act.onShow();
  assert.equal(act.data.isMember, true);
  assert.equal(act.data.v.status, "1 人参与");

  // 手动加一个人
  act.openAddMember();
  act.openManual();
  act.onManualInput({ detail: { value: "阿林" } });
  await act.addManual();
  assert.equal(act.data.v.avatars.length, 2);

  // 邀请码
  act.openInvite();
  act.copyCode();
  assert.equal(me.log.clipboard, act.data.v.code);
  assert.equal(act.data.copied, true);
  act.closeOverlay();

  // 记一笔：$120 两人分
  act.openExpense();
  assert.equal(act.data.f.currency, "USD");
  assert.equal(act.data.f.canSubmit, false);
  act.onAmount({ detail: { value: "120" } });
  act.onTitle({ detail: { value: "晚饭" } });
  act.toggleChip(ev({ id: act.data.f.chips[0].id }));
  act.toggleChip(ev({ id: act.data.f.chips[1].id }));
  assert.equal(act.data.f.preview, "均分 · 每人 $60.00");
  await act.submitExpense();
  assert.equal(act.data.overlay, "");
  assert.equal(act.data.v.count, 1);

  // 再记一笔韩元，阿林垫付 ₩42,000，两人分
  act.openExpense();
  act.pickExpenseCurrency(ev({ code: "KRW" }));
  assert.equal(act.data.f.symbol, "₩");
  assert.equal(act.data.f.inputType, "number");
  act.onAmount({ detail: { value: "42000" } });
  act.onTitle({ detail: { value: "烤肉" } });
  act.onPayer({ detail: { value: "1" } });
  act.toggleChip(ev({ id: act.data.f.chips[0].id }));
  act.toggleChip(ev({ id: act.data.f.chips[1].id }));
  await act.submitExpense();
  assert.equal(act.data.v.total, "$120.00 + ₩42,000");
  assert.equal(act.data.v.multi, true);
  assert.equal(act.data.v.expenses[0].title, "烤肉");
  assert.equal(act.data.v.expenses[0].sub, "阿林 垫付 · 2 人均分");

  // 首页：我欠阿林 ₩21,000，阿林欠我 $60 → 我净收
  home = me.open("index");
  await home.onShow();
  assert.equal(home.data.shown.length, 1);
  assert.equal(home.data.shown[0].total, "$120.00 + ₩42,000");
  assert.equal(home.data.shown[0].mineLabel, "你应收");
  // 换成人民币显示
  await home.pickCurrency(ev({ code: "CNY" }));
  assert.equal(home.data.hc, "CNY");
  assert.ok(home.data.shown[0].mine.startsWith("¥"));

  // ---------- 朋友阿林用邀请码加入并认领 ----------
  const code = act.data.v.code;
  const lin = phone(handle, "o-lin");
  const n2 = lin.open("name");
  await n2.onSubmit({ detail: { value: { name: "Lin" } } });
  const join = lin.open("join");
  join.onInput({ detail: { value: code.toLowerCase() } });
  assert.deepEqual(join.data.cells, code.split(""));
  await join.join();
  assert.equal(lin.log.nav.pop(), `/pages/activity/activity?id=${id}`);
  let linAct = lin.open("activity", { id });
  await linAct.onShow();
  assert.equal(linAct.data.isMember, false);
  assert.equal(linAct.data.j.unclaimed[0].name, "阿林");
  await linAct.joinAs(ev({ id: linAct.data.j.unclaimed[0].id }));
  assert.equal(linAct.data.isMember, true);
  assert.equal(linAct.data.v.expenses[0].sub, "你 垫付 · 2 人均分");

  // 阿林的首页：要付给小美
  const linHome = lin.open("index");
  await linHome.onShow();
  assert.equal(linHome.data.debt.rows.length, 1);
  assert.equal(linHome.data.debt.rows[0].toName, "小美");

  // ---------- 我结算 ----------
  me.use();
  act = me.open("activity", { id });
  await act.onShow();
  // 删除确认
  act.confirmDelete(ev({ id: act.data.v.expenses[0].id }));
  assert.equal(act.data.del.text, "烤肉 · ₩42,000");
  act.closeOverlay();
  act.confirmSettle();
  await act.doSettle();
  assert.equal(act.data.v.settled, true);
  // 两种货币 → 用我的首页货币（CNY）结算
  assert.equal(act.data.v.st.disp, "CNY");
  assert.equal(act.data.v.st.transfers.length, 1);
  assert.equal(act.data.v.st.transfers[0].to, "你");
  act.pickDisp(ev({ code: "USD" }));
  assert.match(act.data.v.st.rateNote, /^结算时汇率 {2}¥1 = \$0\.1502$/);
  assert.ok(act.data.v.st.transfers[0].amount.startsWith("$"));
  await act.markPaid(ev({ index: 0, paid: false }));
  assert.equal(act.data.v.st.transfers[0].paid, true);

  // 结算后首页：没有欠款，卡片在已结算里
  home = me.open("index");
  await home.onShow();
  assert.equal(home.data.debt.rows.length, 0);
  home.setFilter(ev({ f: "settled" }));
  assert.equal(home.data.shown.length, 1);
  assert.equal(home.data.shown[0].sub, "2 人 · 已封存");

  // 分享卡片
  assert.equal(act.onShareAppMessage().path, `/pages/activity/activity?id=${id}`);
});
