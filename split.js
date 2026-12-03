// 分账计算逻辑：纯函数，不依赖网页、不依赖数据库。
// 以后做小程序时，这个文件可以原样复制过去。
//
// 金额一律用「分」（整数）计算，避免小数误差。
//
// 数据格式：
//   members:  [{ id, name }]
//   expenses: [{ id, amountCents, payerId, participantIds: [id, ...] }]

/**
 * 把一笔钱平均分给若干人，精确到分。
 * 除不尽的零头按参与人顺序，从第一个人开始每人多分 1 分。
 * 例如 100 分给 3 人 → [34, 33, 33]
 */
export function splitEvenly(amountCents, count) {
  if (!Number.isInteger(amountCents) || amountCents < 0) {
    throw new Error("金额必须是非负整数（单位：分）");
  }
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error("参与人数必须大于 0");
  }
  const base = Math.floor(amountCents / count);
  const remainder = amountCents - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));
}

/**
 * 算出每个人的净额（单位：分）。
 * 正数 = 别人欠他的钱（他多付了）；负数 = 他欠别人的钱。
 * 所有人的净额加起来一定是 0。
 * 参与人或付款人已经不在成员列表里的账目会被跳过，并在 skipped 里返回。
 */
export function computeBalances(members, expenses) {
  const balances = new Map(members.map((m) => [m.id, 0]));
  const skipped = [];

  for (const e of expenses) {
    const participants = [...new Set(e.participantIds || [])];
    const valid =
      balances.has(e.payerId) &&
      participants.length > 0 &&
      participants.every((id) => balances.has(id));
    if (!valid) {
      skipped.push(e.id);
      continue;
    }
    const shares = splitEvenly(e.amountCents, participants.length);
    balances.set(e.payerId, balances.get(e.payerId) + e.amountCents);
    participants.forEach((id, i) => {
      balances.set(id, balances.get(id) - shares[i]);
    });
  }

  return { balances, skipped };
}

/**
 * 根据净额给出转账方案：谁转给谁多少。
 * 做法：每次让欠得最多的人转给被欠得最多的人，直到所有人结清。
 * 这样转账笔数最多是「人数 - 1」，日常分账里基本就是最少的笔数。
 * 返回 [{ from, to, amountCents }]
 */
export function settle(balances) {
  const creditors = [];
  const debtors = [];
  for (const [id, cents] of balances) {
    if (cents > 0) creditors.push({ id, cents });
    else if (cents < 0) debtors.push({ id, cents: -cents });
  }

  const byAmountDesc = (a, b) => b.cents - a.cents || String(a.id).localeCompare(String(b.id));
  const transfers = [];

  while (creditors.length && debtors.length) {
    creditors.sort(byAmountDesc);
    debtors.sort(byAmountDesc);
    const c = creditors[0];
    const d = debtors[0];
    const amount = Math.min(c.cents, d.cents);
    transfers.push({ from: d.id, to: c.id, amountCents: amount });
    c.cents -= amount;
    d.cents -= amount;
    if (c.cents === 0) creditors.shift();
    if (d.cents === 0) debtors.shift();
  }

  return transfers;
}

/**
 * 把用户输入的金额（如 "12.5"、"$1,200.00"）转成分。无效输入返回 null。
 */
export function parseAmountToCents(input) {
  const cleaned = String(input ?? "").replace(/[$¥￥,\s]/g, "");
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** 分 → 显示用的金额字符串，如 1234 → "12.34" */
export function formatCents(cents) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}${whole}.${frac}`;
}
