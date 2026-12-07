// 自动生成，不要直接改：源文件是仓库根目录的 split.js，改完运行 node scripts/build-mp.mjs
// 分账计算逻辑：纯函数，不依赖网页、不依赖数据库。
// 以后做小程序时，这个文件可以原样复制过去。
//
// 金额一律用货币的最小单位（整数）计算，避免小数误差：
//   美元、人民币用「分」，韩元用「元」（韩元没有小数）。
//
// 数据格式：
//   members:  [{ id, name }]
//   expenses: [{ id, amountCents, currency, payerId, participantIds: [id, ...] }]
//   （amountCents 是该货币的最小单位；currency 缺省为 USD）

// 支持的货币（顺序就是下拉列表里的顺序）。
// decimals：金额最小单位的位数。日元、韩元、新台币日常都不用小数，按整数记。
// 符号：人民币用 ¥，日元用 JP¥ 区分；新台币 NT$，港币 HK$。
const CURRENCIES = {
  USD: { code: "USD", symbol: "$", decimals: 2, name: "美元" },
  EUR: { code: "EUR", symbol: "€", decimals: 2, name: "欧元" },
  GBP: { code: "GBP", symbol: "£", decimals: 2, name: "英镑" },
  KRW: { code: "KRW", symbol: "₩", decimals: 0, name: "韩元" },
  JPY: { code: "JPY", symbol: "JP¥", decimals: 0, name: "日元" },
  CNY: { code: "CNY", symbol: "¥", decimals: 2, name: "人民币" },
  TWD: { code: "TWD", symbol: "NT$", decimals: 0, name: "新台币" },
  HKD: { code: "HKD", symbol: "HK$", decimals: 2, name: "港币" },
};
const CURRENCY_CODES = Object.keys(CURRENCIES);
const DEFAULT_CURRENCY = "USD";

const cur = (code) => CURRENCIES[code] || CURRENCIES[DEFAULT_CURRENCY];

/**
 * 把一笔钱平均分给若干人，精确到最小单位。
 * 除不尽的零头按参与人顺序，从第一个人开始每人多分 1。
 * 例如 100 分给 3 人 → [34, 33, 33]
 */
function splitEvenly(amount, count) {
  if (!Number.isInteger(amount) || amount < 0) {
    throw new Error("金额必须是非负整数（最小货币单位）");
  }
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error("参与人数必须大于 0");
  }
  const base = Math.floor(amount / count);
  const remainder = amount - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));
}

function isValidExpense(e, memberIds) {
  const participants = e.participantIds || [];
  return (
    memberIds.has(e.payerId) &&
    participants.length > 0 &&
    participants.every((id) => memberIds.has(id))
  );
}

/**
 * 某个人在一笔账里分摊多少（最小单位）。不参与则为 0。
 */
function shareOf(expense, memberId) {
  const participants = [...new Set(expense.participantIds || [])];
  const i = participants.indexOf(memberId);
  if (i < 0) return 0;
  return splitEvenly(expense.amountCents, participants.length)[i];
}

/**
 * 按货币分别算出每个人的净额。
 * 返回 { byCurrency: Map<货币, Map<成员id, 金额>>, skipped: [账目id] }
 * 正数 = 别人欠他的；负数 = 他欠别人的。每种货币内所有人加起来都是 0。
 */
function computeBalancesByCurrency(members, expenses) {
  const memberIds = new Set(members.map((m) => m.id));
  const byCurrency = new Map();
  const skipped = [];

  for (const e of expenses) {
    if (!isValidExpense(e, memberIds)) {
      skipped.push(e.id);
      continue;
    }
    const code = cur(e.currency).code;
    if (!byCurrency.has(code)) byCurrency.set(code, new Map(members.map((m) => [m.id, 0])));
    const balances = byCurrency.get(code);
    const participants = [...new Set(e.participantIds)];
    const shares = splitEvenly(e.amountCents, participants.length);
    balances.set(e.payerId, balances.get(e.payerId) + e.amountCents);
    participants.forEach((id, i) => balances.set(id, balances.get(id) - shares[i]));
  }
  return { byCurrency, skipped };
}

/**
 * 只有一种货币时的净额（兼容旧写法）。
 */
function computeBalances(members, expenses) {
  const memberIds = new Set(members.map((m) => m.id));
  const balances = new Map(members.map((m) => [m.id, 0]));
  const skipped = [];
  for (const e of expenses) {
    if (!isValidExpense(e, memberIds)) {
      skipped.push(e.id);
      continue;
    }
    const participants = [...new Set(e.participantIds)];
    const shares = splitEvenly(e.amountCents, participants.length);
    balances.set(e.payerId, balances.get(e.payerId) + e.amountCents);
    participants.forEach((id, i) => balances.set(id, balances.get(id) - shares[i]));
  }
  return { balances, skipped };
}

/**
 * 把金额从一种货币换算成另一种（最小单位，四舍五入）。
 * rates：1 美元等于多少该货币，例如 { USD: 1, CNY: 7.1, KRW: 1400 }
 */
function convert(amount, from, to, rates) {
  if (from === to) return amount;
  const major = amount / 10 ** cur(from).decimals;
  const usd = major / rates[from];
  return Math.round(usd * rates[to] * 10 ** cur(to).decimals);
}

/**
 * 把各货币的净额统一换算成一种货币，并保证总和仍为 0（四舍五入的零头补给金额最大的人）。
 */
function balancesInCurrency(byCurrency, members, target, rates) {
  const result = new Map(members.map((m) => [m.id, 0]));
  for (const [code, balances] of byCurrency) {
    for (const [id, amount] of balances) {
      result.set(id, result.get(id) + convert(amount, code, target, rates));
    }
  }
  let sum = 0;
  for (const v of result.values()) sum += v;
  if (sum !== 0 && result.size) {
    let pick = null;
    for (const [id, v] of result) if (pick === null || Math.abs(v) > Math.abs(result.get(pick))) pick = id;
    result.set(pick, result.get(pick) - sum);
  }
  return result;
}

/**
 * 根据净额给出转账方案：谁转给谁多少。
 * 做法：每次让欠得最多的人转给被欠得最多的人，直到所有人结清。
 * 这样转账笔数最多是「人数 - 1」，日常分账里基本就是最少的笔数。
 * 返回 [{ from, to, amountCents }]
 */
function settle(balances) {
  const creditors = [];
  const debtors = [];
  for (const [id, amount] of balances) {
    if (amount > 0) creditors.push({ id, amount });
    else if (amount < 0) debtors.push({ id, amount: -amount });
  }

  const byAmountDesc = (a, b) => b.amount - a.amount || String(a.id).localeCompare(String(b.id));
  const transfers = [];

  while (creditors.length && debtors.length) {
    creditors.sort(byAmountDesc);
    debtors.sort(byAmountDesc);
    const c = creditors[0];
    const d = debtors[0];
    const amount = Math.min(c.amount, d.amount);
    transfers.push({ from: d.id, to: c.id, amountCents: amount });
    c.amount -= amount;
    d.amount -= amount;
    if (c.amount === 0) creditors.shift();
    if (d.amount === 0) debtors.shift();
  }
  return transfers;
}

/**
 * 把用户输入的金额（如 "12.5"、"$1,200.00"）转成该货币的最小单位。无效输入返回 null。
 */
function parseAmount(input, currency = DEFAULT_CURRENCY) {
  const { decimals } = cur(currency);
  // 去掉货币符号、字母前缀（NT、HK、JP）、千分位逗号和空格
  const cleaned = String(input == null ? "" : input).replace(/[A-Za-z$¥￥₩€£,\s]/g, "");
  const pattern = decimals ? new RegExp(`^\\d+(\\.\\d{0,${decimals}})?$`) : /^\d+$/;
  if (!pattern.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const value = Number(whole) * 10 ** decimals + Number((frac + "00").slice(0, decimals) || 0);
  return Number.isSafeInteger(value) ? value : null;
}

/** 兼容旧名字：美元金额 → 分 */
const parseAmountToCents = (input) => parseAmount(input, "USD");

/** 最小单位 → 显示用字符串，如 (1234, "USD") → "$12.34"，(42000, "KRW") → "₩42,000" */
function formatMoney(amount, currency = DEFAULT_CURRENCY) {
  const { symbol, decimals } = cur(currency);
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  const unit = 10 ** decimals;
  // 千分位手动加逗号：小程序里 toLocaleString 在不同手机上结果不一致
  const whole = String(Math.floor(abs / unit)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = decimals ? "." + String(abs % unit).padStart(decimals, "0") : "";
  return `${sign}${symbol}${whole}${frac}`;
}

/** 不带货币符号的金额，如 1234 → "12.34" */
function formatCents(cents) {
  return formatMoney(cents, "USD").replace("$", "");
}

/**
 * 多种货币的金额合在一起显示，如 "$360.00 + ₩42,000"。
 * totals: Map<货币, 金额>；全为 0 时显示 fallback 货币的 0。
 */
function formatMulti(totals, fallback = DEFAULT_CURRENCY) {
  const parts = CURRENCY_CODES.filter((c) => totals.get(c)).map((c) => formatMoney(totals.get(c), c));
  return parts.length ? parts.join(" + ") : formatMoney(0, fallback);
}

module.exports = { CURRENCIES, CURRENCY_CODES, DEFAULT_CURRENCY, splitEvenly, shareOf, computeBalancesByCurrency, computeBalances, convert, balancesInCurrency, settle, parseAmount, parseAmountToCents, formatMoney, formatCents, formatMulti };
