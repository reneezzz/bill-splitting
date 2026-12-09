// 云函数的业务逻辑。数据库和汇率从外面传进来，方便在本地用模拟数据库测试。
//
// 集合：
//   users      { _id: openid, name, homeCurrency }
//   activities { name, code, status: active|settled, createdBy, createdAt,
//                members: [{ id, name, openid|null }], memberOpenids: [...],
//                settlement: null | { base, rates, estimated, transfers: [{ from, to, amount, paid }] }, settledAt }
//   expenses   { activityId, title, amountCents, currency, payerId, participantIds, createdBy, createdAt }
//   meta       { _id: "rates", at, rates, estimated }

const {
  CURRENCIES,
  computeBalancesByCurrency,
  balancesInCurrency,
  settle,
} = require("./split.js");

const COLLECTIONS = ["users", "activities", "expenses", "meta"];
// 邀请码字符：去掉容易看错的 0/O、1/I/L
const CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const RATES_MAX_AGE = 12 * 60 * 60 * 1000;
const RATES_FRESH_AGE = 60 * 60 * 1000;

class UserError extends Error {}
const fail = (msg) => {
  throw new UserError(msg);
};

function randomId(len = 10) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function cleanText(v, max, what) {
  const s = String(v == null ? "" : v).trim();
  if (!s) fail(`${what}不能为空`);
  if ([...s].length > max) fail(`${what}最多 ${max} 个字`);
  return s;
}

function cleanCurrency(c) {
  if (!CURRENCIES[c]) fail("不支持这种货币");
  return c;
}

function createLogic({ db, now = () => new Date(), fetchLatestRates }) {
  const _ = db.command;

  async function ensureCollections() {
    for (const name of COLLECTIONS) {
      try {
        await db.createCollection(name);
      } catch (e) {
        // 已经存在就忽略
      }
    }
  }

  // 第一次运行时集合还不存在，自动建好再重试一次
  async function withCollections(fn) {
    try {
      return await fn();
    } catch (e) {
      const msg = String((e && (e.errMsg || e.message)) || e);
      if (/not exist|DATABASE_COLLECTION_NOT_EXIST|-502005/i.test(msg)) {
        await ensureCollections();
        return fn();
      }
      throw e;
    }
  }

  async function getOne(collection, id) {
    try {
      const res = await db.collection(collection).doc(id).get();
      return res.data || null;
    } catch (e) {
      return null;
    }
  }

  async function getAll(query) {
    const out = [];
    const PAGE = 100;
    for (let skip = 0; ; skip += PAGE) {
      const res = await query.skip(skip).limit(PAGE).get();
      out.push(...res.data);
      if (res.data.length < PAGE) break;
    }
    return out;
  }

  async function getUser(openid) {
    return getOne("users", openid);
  }

  async function requireUser(openid) {
    const user = await getUser(openid);
    if (!user || !user.name) fail("请先填写你的名字");
    return user;
  }

  async function getActivity(id) {
    if (!id) fail("缺少活动");
    const a = await getOne("activities", id);
    if (!a) fail("找不到这个活动");
    return a;
  }

  function myMemberId(activity, openid) {
    const m = activity.members.find((x) => x.openid === openid);
    return m ? m.id : null;
  }

  function requireMember(activity, openid) {
    const id = myMemberId(activity, openid);
    if (!id) fail("你还不是这个活动的成员");
    return id;
  }

  function requireActive(activity) {
    if (activity.status === "settled") fail("这个活动已经结算封存了");
  }

  async function listExpenses(activityIds) {
    if (!activityIds.length) return [];
    const all = [];
    // in 查询一次最多放 100 个 id
    for (let i = 0; i < activityIds.length; i += 100) {
      const ids = activityIds.slice(i, i + 100);
      all.push(...(await getAll(db.collection("expenses").where({ activityId: _.in(ids) }))));
    }
    return all.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  }

  // fresh：结算用，缓存超过 1 小时就重新取；平时缓存 12 小时
  async function latestRates({ fresh = false } = {}) {
    const cached = await getOne("meta", "rates");
    const age = cached ? now() - new Date(cached.at) : Infinity;
    const maxAge = fresh ? RATES_FRESH_AGE : RATES_MAX_AGE;
    if (cached && !cached.estimated && age < maxAge) {
      return { rates: cached.rates, estimated: false };
    }
    const got = await fetchLatestRates();
    if (got.estimated && cached && !cached.estimated) {
      // 接口取不到时，宁可用上次取到的真实汇率
      return { rates: cached.rates, estimated: false };
    }
    try {
      await db
        .collection("meta")
        .doc("rates")
        .set({ data: { at: now(), rates: got.rates, estimated: !!got.estimated } });
    } catch (e) {
      console.warn("汇率缓存写入失败", e);
    }
    return got;
  }

  async function uniqueCode() {
    for (let tries = 0; tries < 20; tries++) {
      let code = "";
      for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      const res = await db.collection("activities").where({ code }).limit(1).get();
      if (!res.data.length) return code;
    }
    fail("邀请码生成失败，请再试一次");
  }

  const actions = {
    // 打开小程序时调用：拿到自己的 openid 和资料
    async login({ openid }) {
      const user = await getUser(openid);
      return { openid, user };
    },

    async setProfile({ openid }, { name, homeCurrency }) {
      const data = {};
      if (name !== undefined) data.name = cleanText(name, 20, "名字");
      if (homeCurrency !== undefined) data.homeCurrency = cleanCurrency(homeCurrency);
      const existing = await getUser(openid);
      const user = { name: "", homeCurrency: "USD", ...(existing || {}), ...data };
      delete user._id;
      if (!user.name) fail("名字不能为空");
      await db.collection("users").doc(openid).set({ data: user });
      return { user: { _id: openid, ...user } };
    },

    // 首页：我参加的所有活动和它们的账
    async listMine({ openid }) {
      const activities = await getAll(
        db.collection("activities").where({ memberOpenids: openid }).orderBy("createdAt", "desc"),
      );
      const expenses = await listExpenses(activities.map((a) => a._id));
      const fx = await latestRates();
      return { activities, expenses, rates: fx.rates, estimated: fx.estimated };
    },

    async create({ openid }, { name }) {
      const user = await requireUser(openid);
      const activity = {
        name: cleanText(name, 30, "活动名称"),
        code: await uniqueCode(),
        status: "active",
        createdBy: openid,
        createdAt: now(),
        members: [{ id: randomId(), name: user.name, openid }],
        memberOpenids: [openid],
        settlement: null,
        settledAt: null,
      };
      const res = await db.collection("activities").add({ data: activity });
      return { activity: { _id: res._id, ...activity } };
    },

    // 活动详情（不是成员也能看到名字和成员，用来决定怎么加入）
    async get({ openid }, { id }) {
      const activity = await getActivity(id);
      const me = myMemberId(activity, openid);
      const expenses = me ? await listExpenses([id]) : [];
      return { activity, expenses, myMemberId: me };
    },

    async findByCode(_ctx, { code }) {
      const c = String(code || "").trim().toUpperCase();
      if (!/^[A-Z0-9]{4}$/.test(c)) fail("邀请码是 4 位");
      const res = await db.collection("activities").where({ code: c }).limit(1).get();
      if (!res.data.length) fail("没有找到这个邀请码的活动");
      return { id: res.data[0]._id, name: res.data[0].name };
    },

    // 加入活动：可以认领一个手动添加、还没人认领的成员，或者作为新成员加入
    async join({ openid }, { id, claimMemberId }) {
      const user = await requireUser(openid);
      const activity = await getActivity(id);
      const existing = myMemberId(activity, openid);
      if (existing) return { myMemberId: existing };

      const members = activity.members.slice();
      let memberId;
      if (claimMemberId) {
        const m = members.find((x) => x.id === claimMemberId);
        if (!m) fail("找不到这个成员");
        if (m.openid) fail("这个成员已经被别人认领了");
        m.openid = openid;
        memberId = m.id;
      } else {
        requireActive(activity);
        if (members.some((x) => x.name === user.name)) {
          fail(`活动里已经有叫「${user.name}」的人了，如果是你，请选择认领`);
        }
        memberId = randomId();
        members.push({ id: memberId, name: user.name, openid });
      }
      await db
        .collection("activities")
        .doc(id)
        .update({ data: { members, memberOpenids: _.addToSet(openid) } });
      return { myMemberId: memberId };
    },

    // 手动添加成员（不用微信，填个名字）
    async addMember({ openid }, { id, name }) {
      const activity = await getActivity(id);
      requireMember(activity, openid);
      requireActive(activity);
      const n = cleanText(name, 20, "名字");
      if (activity.members.some((x) => x.name === n)) fail("已经有同名的人了，换个名字吧");
      const member = { id: randomId(), name: n, openid: null };
      await db
        .collection("activities")
        .doc(id)
        .update({ data: { members: _.push([member]) } });
      return { member };
    },

    async addExpense({ openid }, { id, title, amountCents, currency, payerId, participantIds }) {
      const activity = await getActivity(id);
      requireMember(activity, openid);
      requireActive(activity);
      const ids = new Set(activity.members.map((m) => m.id));
      const amt = Number(amountCents);
      if (!Number.isSafeInteger(amt) || amt <= 0) fail("金额要大于 0");
      if (!ids.has(payerId)) fail("垫付的人不在这个活动里");
      const parts = [...new Set(participantIds || [])];
      if (!parts.length) fail("至少选一个人来分摊");
      if (!parts.every((p) => ids.has(p))) fail("分摊的人不在这个活动里");
      const expense = {
        activityId: id,
        title: cleanText(title, 30, "花在什么上"),
        amountCents: amt,
        currency: cleanCurrency(currency),
        payerId,
        participantIds: parts,
        createdBy: openid,
        createdAt: now(),
      };
      const res = await db.collection("expenses").add({ data: expense });
      return { expense: { _id: res._id, ...expense } };
    },

    async deleteExpense({ openid }, { expenseId }) {
      const expense = await getOne("expenses", expenseId);
      if (!expense) fail("这笔账已经不在了");
      const activity = await getActivity(expense.activityId);
      requireMember(activity, openid);
      requireActive(activity);
      await db.collection("expenses").doc(expenseId).remove();
      return { ok: true };
    },

    // 结算：锁定当时的汇率，算出谁转给谁
    async settle({ openid }, { id }) {
      const activity = await getActivity(id);
      requireMember(activity, openid);
      requireActive(activity);
      const expenses = await listExpenses([id]);
      if (!expenses.length) fail("还没有支出，不需要结算");
      const user = await getUser(openid);
      const currencies = [...new Set(expenses.map((e) => e.currency))];
      const base = currencies.length === 1 ? currencies[0] : (user && user.homeCurrency) || "USD";
      const fx = await latestRates({ fresh: true });
      const { byCurrency } = computeBalancesByCurrency(activity.members, expenses);
      const balances = balancesInCurrency(byCurrency, activity.members, base, fx.rates);
      const transfers = settle(balances).map((t) => ({
        from: t.from,
        to: t.to,
        amount: t.amountCents,
        paid: false,
      }));
      const settlement = { base, rates: fx.rates, estimated: !!fx.estimated, transfers };
      await db
        .collection("activities")
        .doc(id)
        .update({ data: { status: "settled", settledAt: now(), settlement } });
      return { settlement };
    },

    async markPaid({ openid }, { id, index, paid }) {
      const activity = await getActivity(id);
      requireMember(activity, openid);
      if (activity.status !== "settled" || !activity.settlement) fail("活动还没结算");
      const transfers = activity.settlement.transfers.slice();
      if (!transfers[index]) fail("找不到这笔转账");
      transfers[index] = { ...transfers[index], paid: !!paid };
      await db
        .collection("activities")
        .doc(id)
        .update({ data: { "settlement.transfers": transfers } });
      return { transfers };
    },

    async rates() {
      return latestRates();
    },
  };

  return async function handle(ctx, event) {
    const fn = actions[event && event.action];
    if (!fn) return { ok: false, error: "未知操作" };
    try {
      const data = await withCollections(() => fn(ctx, event));
      return { ok: true, ...data };
    } catch (e) {
      if (e instanceof UserError) return { ok: false, error: e.message };
      console.error(event.action, e);
      // 带上一小段原因，方便截图排查
      const why = String((e && (e.errMsg || e.message)) || e).slice(0, 80);
      return { ok: false, error: `服务器出错了（${event.action}：${why}）` };
    }
  };
}

module.exports = { createLogic, CODE_CHARS };
