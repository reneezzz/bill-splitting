// 页面共用的小工具：头像、名字、汇率显示、「我」在某个活动里的情况
const {
  CURRENCIES,
  CURRENCY_CODES,
  shareOf,
  computeBalancesByCurrency,
  balancesInCurrency,
  settle,
  convert,
  formatMoney,
} = require("./split.js");

const AVATAR_COLORS = ["var(--sunk)", "var(--yellow)", "var(--green-light)"];

function avatarText(name) {
  const s = Array.from(String(name || "").trim());
  if (!s.length) return "?";
  // 中文名取最后一个字（小林 → 林），英文名取首字母
  return /[一-鿿]/.test(s[s.length - 1]) ? s[s.length - 1] : s[0].toUpperCase();
}

// 头像：自己是绿色的「你」，其他人按顺序轮换三种底色
function avatarOf(member, members, meId) {
  if (member.id === meId) return { id: member.id, text: "你", bg: "var(--green)" };
  const others = members.filter((m) => m.id !== meId);
  const i = Math.max(0, others.findIndex((m) => m.id === member.id));
  return { id: member.id, text: avatarText(member.name), bg: AVATAR_COLORS[i % AVATAR_COLORS.length] };
}

function nameOf(id, members, meId) {
  if (id === meId) return "你";
  const m = members.find((x) => x.id === id);
  return m ? m.name : "（已删除）";
}

function myIdIn(activity, openid) {
  const m = (activity.members || []).find((x) => x.openid && x.openid === openid);
  return m ? m.id : null;
}

// 货币选择列表
function currencyList(selected) {
  return CURRENCY_CODES.map((c) => ({ code: c, name: CURRENCIES[c].name, on: c === selected }));
}

function addCommas(s) {
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// 「结算时汇率  $1 = ¥6.66」
function rateNote(st, disp) {
  if (!st || disp === st.base) return "";
  const one = Math.pow(10, CURRENCIES[st.base].decimals);
  const x = st.rates[disp] / st.rates[st.base];
  const d = x >= 100 ? 0 : x >= 1 ? 2 : 4;
  let s = x.toFixed(d);
  // 小数位最多 d 位、最少 2 位（整数时不要小数）
  if (d > 2) s = s.replace(/0{1,2}$/, "");
  const parts = s.split(".");
  const num = addCommas(parts[0]) + (parts[1] ? "." + parts[1] : "");
  const left = formatMoney(one, st.base).replace(/\.0+$/, "");
  return `结算时汇率  ${left} = ${CURRENCIES[disp].symbol}${num}${st.estimated ? "（估计值）" : ""}`;
}

// 某个活动里「我」的情况。hc = 首页显示用的货币
function analyze(activity, expenses, meId, hc, rates) {
  const byCur = new Map();
  const myShares = new Map();
  for (const e of expenses) {
    byCur.set(e.currency, (byCur.get(e.currency) || 0) + e.amountCents);
    const s = meId ? shareOf(e, meId) : 0;
    if (s) myShares.set(e.currency, (myShares.get(e.currency) || 0) + s);
  }
  const members = activity.members || [];
  let owe = [];
  let net = 0;
  const st = activity.status === "settled" && activity.settlement;
  if (st) {
    owe = st.transfers
      .filter((t) => t.from === meId && !t.paid)
      .map((t) => ({ to: t.to, amount: convert(t.amount, st.base, hc, st.rates) }));
    net = -owe.reduce((s, x) => s + x.amount, 0);
  } else if (meId && expenses.length) {
    const { byCurrency } = computeBalancesByCurrency(members, expenses);
    const inHc = balancesInCurrency(byCurrency, members, hc, rates);
    net = inHc.get(meId) || 0;
    owe = settle(inHc)
      .filter((t) => t.from === meId)
      .map((t) => ({ to: t.to, amount: t.amountCents }));
  }
  return { byCur, myShares, owe, net };
}

module.exports = { avatarText, avatarOf, nameOf, myIdIn, currencyList, rateNote, analyze };
