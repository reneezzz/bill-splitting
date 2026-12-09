// 用假数据库跑一遍云函数的完整流程：起名 → 建活动 → 邀请码加入 → 手动加人 → 记账 → 删账 → 结算 → 标记已付
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createLogic, CODE_CHARS } = require("../cloudfunctions/api/logic.js");
const { createMockDb } = require("./mockdb.js");

const RATES = { USD: 1, EUR: 0.923, GBP: 0.77, KRW: 1318, JPY: 160.8, CNY: 6.66, TWD: 33, HKD: 7.84 };

function setup(opts = {}) {
  const db = createMockDb(opts);
  let fetches = 0;
  const clock = { t: Date.parse("2026-12-08T12:00:00Z") };
  const handle = createLogic({
    db,
    now: () => new Date(clock.t),
    fetchLatestRates: async () => {
      fetches++;
      return { rates: RATES, estimated: false };
    },
  });
  const as = (openid) => (action, data = {}) => handle({ openid }, { action, ...data });
  return { db, as, fetches: () => fetches, clock };
}

test("完整流程", async () => {
  const { as } = setup();
  const me = as("o-me");
  const lin = as("o-lin");
  const zhe = as("o-zhe");

  assert.equal((await me("login")).user, null);
  assert.equal((await me("create", { name: "周末聚餐" })).error, "请先填写你的名字");

  await me("setProfile", { name: "小雨" });
  await lin("setProfile", { name: "小林" });
  await zhe("setProfile", { name: "阿哲", homeCurrency: "EUR" });
  assert.equal((await me("login")).user.name, "小雨");

  const { activity } = await me("create", { name: "周末聚餐" });
  assert.match(activity.code, new RegExp(`^[${CODE_CHARS}]{4}$`));
  const id = activity._id;

  // 小林用邀请码加入
  const found = await lin("findByCode", { code: activity.code.toLowerCase() });
  assert.equal(found.id, id);
  const notMember = await lin("get", { id });
  assert.equal(notMember.myMemberId, null);
  assert.deepEqual(notMember.expenses, []);
  const joined = await lin("join", { id });
  assert.ok(joined.myMemberId);
  assert.equal((await lin("join", { id })).myMemberId, joined.myMemberId, "重复加入不会多出一个人");

  // 先手动添加「阿哲」，阿哲本人再点链接认领
  const { member: zheManual } = await me("addMember", { id, name: "阿哲" });
  assert.equal((await me("addMember", { id, name: "阿哲" })).error, "已经有同名的人了，换个名字吧");
  assert.match((await zhe("join", { id })).error, /已经有叫「阿哲」的人/);
  const claimed = await zhe("join", { id, claimMemberId: zheManual.id });
  assert.equal(claimed.myMemberId, zheManual.id);
  assert.equal((await as("o-x")("setProfile", { name: "路人" })).ok, true);
  assert.equal((await as("o-x")("join", { id, claimMemberId: zheManual.id })).error, "这个成员已经被别人认领了");

  const { activity: a2, myMemberId: meId } = await me("get", { id });
  const ids = Object.fromEntries(a2.members.map((m) => [m.name, m.id]));
  assert.equal(a2.members.length, 3);
  assert.deepEqual(a2.memberOpenids.sort(), ["o-lin", "o-me", "o-zhe"]);

  // 记账
  const all = [ids["小雨"], ids["小林"], ids["阿哲"]];
  await lin("addExpense", { id, title: "饮料", amountCents: 12000, currency: "USD", payerId: ids["小林"], participantIds: all });
  await lin("addExpense", { id, title: "晚餐", amountCents: 24000, currency: "USD", payerId: ids["小林"], participantIds: all });
  const { expense: taxi } = await me("addExpense", { id, title: "打车", amountCents: 6000, currency: "USD", payerId: meId, participantIds: all });
  assert.equal((await me("addExpense", { id, title: "x", amountCents: 0, currency: "USD", payerId: meId, participantIds: all })).error, "金额要大于 0");
  assert.equal((await me("addExpense", { id, title: "x", amountCents: 100, currency: "XXX", payerId: meId, participantIds: all })).error, "不支持这种货币");
  assert.equal((await me("addExpense", { id, title: "x", amountCents: 100, currency: "USD", payerId: meId, participantIds: [] })).error, "至少选一个人来分摊");
  assert.equal((await as("o-x")("addExpense", { id, title: "x", amountCents: 100, currency: "USD", payerId: meId, participantIds: all })).error, "你还不是这个活动的成员");

  // 记一笔再删掉
  const { expense: oops } = await zhe("addExpense", { id, title: "记错了", amountCents: 999, currency: "KRW", payerId: ids["阿哲"], participantIds: all });
  assert.equal((await me("deleteExpense", { expenseId: oops._id })).ok, true);
  assert.equal((await me("get", { id })).expenses.length, 3);

  // 首页数据
  const mine = await lin("listMine");
  assert.equal(mine.activities.length, 1);
  assert.equal(mine.expenses.length, 3);
  assert.equal(mine.rates.KRW, 1318);

  // 结算：和设计稿的例子一致——阿哲→小林 $140，你→小林 $80
  const { settlement } = await me("settle", { id });
  assert.equal(settlement.base, "USD");
  const named = settlement.transfers.map((t) => [a2.members.find((m) => m.id === t.from).name, a2.members.find((m) => m.id === t.to).name, t.amount]);
  assert.deepEqual(named.sort(), [["小雨", "小林", 8000], ["阿哲", "小林", 14000]].sort());

  // 结算后不能再记账、删账、加人
  assert.equal((await me("addExpense", { id, title: "x", amountCents: 100, currency: "USD", payerId: meId, participantIds: all })).error, "这个活动已经结算封存了");
  assert.equal((await me("deleteExpense", { expenseId: taxi._id })).error, "这个活动已经结算封存了");
  assert.equal((await me("addMember", { id, name: "新人" })).error, "这个活动已经结算封存了");

  // 标记已付
  const idx = settlement.transfers.findIndex((t) => t.from === meId);
  const { transfers } = await lin("markPaid", { id, index: idx, paid: true });
  assert.equal(transfers[idx].paid, true);
  assert.equal((await me("get", { id })).activity.settlement.transfers[idx].paid, true);
});

test("多种货币结算：基准货币用结算人的常用货币", async () => {
  const { as } = setup();
  const a = as("o-a");
  const b = as("o-b");
  await a("setProfile", { name: "A", homeCurrency: "EUR" });
  await b("setProfile", { name: "B" });
  const { activity } = await a("create", { name: "旅行" });
  const id = activity._id;
  await b("join", { id });
  const { activity: act } = await a("get", { id });
  const [ida, idb] = act.members.map((m) => m.id);
  await a("addExpense", { id, title: "酒店", amountCents: 20000, currency: "USD", payerId: ida, participantIds: [ida, idb] });
  await b("addExpense", { id, title: "烤肉", amountCents: 66000, currency: "KRW", payerId: idb, participantIds: [ida, idb] });
  const { settlement } = await a("settle", { id });
  assert.equal(settlement.base, "EUR");
  assert.equal(settlement.transfers.length, 1);
  assert.equal(settlement.transfers[0].from, idb);
  // B 欠 A：100 美元 − 330000 韩元的一半(=33000₩)… 换成欧元
  const usdOwed = 100 - 33000 / 1318;
  assert.ok(Math.abs(settlement.transfers[0].amount - Math.round(usdOwed * 0.923 * 100)) <= 1);
});

test("数据库集合不存在时会自动建好", async () => {
  const { db, as } = setup({ precreate: false });
  const r = await as("o-new")("setProfile", { name: "新人" });
  assert.equal(r.ok, true);
  for (const n of ["users", "activities", "expenses", "meta"]) assert.ok(db.store.has(n));
});

test("汇率缓存：平时 12 小时内不重复去取，结算时超过 1 小时就重新取", async () => {
  const { as, fetches, clock } = setup();
  const u = as("o-u");
  await u("setProfile", { name: "U" });
  await u("rates");
  await u("rates");
  await u("listMine");
  assert.equal(fetches(), 1);
  const { activity } = await u("create", { name: "x" });
  const { activity: act } = await u("get", { id: activity._id });
  const mid = act.members[0].id;
  await u("addExpense", { id: activity._id, title: "t", amountCents: 100, currency: "USD", payerId: mid, participantIds: [mid] });
  clock.t += 2 * 60 * 60 * 1000; // 两小时后结算
  await u("settle", { id: activity._id });
  assert.equal(fetches(), 2);
});

test("邀请码格式检查", async () => {
  const { as } = setup();
  assert.equal((await as("o")("findByCode", { code: "AB" })).error, "邀请码是 4 位");
  assert.equal((await as("o")("findByCode", { code: "ZZZZ" })).error, "没有找到这个邀请码的活动");
  assert.equal((await as("o")("nope")).error, "未知操作");
});
