import { test } from "node:test";
import assert from "node:assert/strict";
import {
  splitEvenly,
  computeBalances,
  settle,
  parseAmountToCents,
  formatCents,
} from "../split.js";

const members = ["A", "B", "C", "D"].map((id) => ({ id, name: id }));

function sumOf(map) {
  let s = 0;
  for (const v of map.values()) s += v;
  return s;
}

function applyTransfers(balances, transfers) {
  const b = new Map(balances);
  for (const t of transfers) {
    b.set(t.from, b.get(t.from) + t.amountCents);
    b.set(t.to, b.get(t.to) - t.amountCents);
  }
  return b;
}

test("平均分摊，零头给前面的人", () => {
  assert.deepEqual(splitEvenly(100, 3), [34, 33, 33]);
  assert.deepEqual(splitEvenly(400, 4), [100, 100, 100, 100]);
  assert.deepEqual(splitEvenly(0, 2), [0, 0]);
});

test("对话里的例子：晚饭 ABCD、打车 BCD", () => {
  const expenses = [
    { id: "e1", amountCents: 40000, payerId: "A", participantIds: ["A", "B", "C", "D"] },
    { id: "e2", amountCents: 30000, payerId: "B", participantIds: ["B", "C", "D"] },
  ];
  const { balances, skipped } = computeBalances(members, expenses);
  assert.deepEqual(skipped, []);
  assert.equal(balances.get("A"), 30000);
  assert.equal(balances.get("B"), 10000);
  assert.equal(balances.get("C"), -20000);
  assert.equal(balances.get("D"), -20000);

  const transfers = settle(balances);
  assert.equal(transfers.length, 3);
  const after = applyTransfers(balances, transfers);
  for (const v of after.values()) assert.equal(v, 0);
});

test("付款人可以不参与这笔账", () => {
  const expenses = [{ id: "e1", amountCents: 3000, payerId: "A", participantIds: ["B", "C"] }];
  const { balances } = computeBalances(members, expenses);
  assert.equal(balances.get("A"), 3000);
  assert.equal(balances.get("B"), -1500);
  assert.equal(balances.get("C"), -1500);
  assert.deepEqual(
    settle(balances).sort((x, y) => x.from.localeCompare(y.from)),
    [
      { from: "B", to: "A", amountCents: 1500 },
      { from: "C", to: "A", amountCents: 1500 },
    ],
  );
});

test("除不尽时净额总和仍为 0，结算后全部清零", () => {
  const expenses = [
    { id: "e1", amountCents: 1001, payerId: "A", participantIds: ["A", "B", "C"] },
    { id: "e2", amountCents: 777, payerId: "C", participantIds: ["B", "C", "D"] },
    { id: "e3", amountCents: 12345, payerId: "D", participantIds: ["A", "B", "C", "D"] },
  ];
  const { balances } = computeBalances(members, expenses);
  assert.equal(sumOf(balances), 0);
  const transfers = settle(balances);
  assert.ok(transfers.length <= members.length - 1);
  for (const v of applyTransfers(balances, transfers).values()) assert.equal(v, 0);
});

test("随机账目：总和为 0、转账不超过 人数-1 笔、结算后清零", () => {
  let seed = 42;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const people = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, name: `p${i}` }));
  for (let round = 0; round < 200; round++) {
    const expenses = Array.from({ length: 1 + Math.floor(rand() * 10) }, (_, k) => {
      const parts = people.filter(() => rand() < 0.6).map((p) => p.id);
      if (parts.length === 0) parts.push(people[0].id);
      return {
        id: `e${k}`,
        amountCents: Math.floor(rand() * 100000),
        payerId: people[Math.floor(rand() * people.length)].id,
        participantIds: parts,
      };
    });
    const { balances } = computeBalances(people, expenses);
    assert.equal(sumOf(balances), 0);
    const transfers = settle(balances);
    assert.ok(transfers.length <= people.length - 1);
    assert.ok(transfers.every((t) => t.amountCents > 0));
    for (const v of applyTransfers(balances, transfers).values()) assert.equal(v, 0);
  }
});

test("成员被删掉后，相关账目被跳过而不是算错", () => {
  const expenses = [{ id: "e1", amountCents: 1000, payerId: "Z", participantIds: ["A"] }];
  const { balances, skipped } = computeBalances(members, expenses);
  assert.deepEqual(skipped, ["e1"]);
  assert.equal(sumOf(balances), 0);
});

test("金额输入解析", () => {
  assert.equal(parseAmountToCents("12.5"), 1250);
  assert.equal(parseAmountToCents("$1,200.00"), 120000);
  assert.equal(parseAmountToCents("0.07"), 7);
  assert.equal(parseAmountToCents("8"), 800);
  assert.equal(parseAmountToCents("1.234"), null);
  assert.equal(parseAmountToCents("-5"), null);
  assert.equal(parseAmountToCents("abc"), null);
  assert.equal(parseAmountToCents(""), null);
});

test("金额显示", () => {
  assert.equal(formatCents(123456), "1,234.56");
  assert.equal(formatCents(7), "0.07");
  assert.equal(formatCents(-2000), "-20.00");
});

import {
  parseAmount,
  formatMoney,
  formatMulti,
  convert,
  computeBalancesByCurrency,
  balancesInCurrency,
  shareOf,
} from "../split.js";

test("各货币的输入与显示", () => {
  assert.equal(parseAmount("42000", "KRW"), 42000);
  assert.equal(parseAmount("42000.5", "KRW"), null);
  assert.equal(parseAmount("¥12.3", "CNY"), 1230);
  assert.equal(formatMoney(4200000, "USD"), "$42,000.00");
  assert.equal(formatMoney(42000, "KRW"), "₩42,000");
  assert.equal(formatMoney(56800, "CNY"), "¥568.00");
});

test("多货币合计显示", () => {
  assert.equal(formatMulti(new Map([["USD", 36000], ["KRW", 42000]])), "$360.00 + ₩42,000");
  assert.equal(formatMulti(new Map()), "$0.00");
});

test("换算", () => {
  const rates = { USD: 1, CNY: 7.1, KRW: 1400 };
  assert.equal(convert(8000, "USD", "CNY", rates), 56800);
  assert.equal(convert(140000, "KRW", "USD", rates), 10000);
  assert.equal(convert(500, "USD", "USD", rates), 500);
});

test("多货币账目：先按货币分开，再统一换算，总和为 0", () => {
  const rates = { USD: 1, CNY: 7.1, KRW: 1400 };
  const people = ["me", "lin", "zhe"].map((id) => ({ id, name: id }));
  const expenses = [
    { id: "1", amountCents: 42000, currency: "KRW", payerId: "me", participantIds: ["me", "lin", "zhe"] },
    { id: "2", amountCents: 12000, currency: "USD", payerId: "lin", participantIds: ["me", "lin", "zhe"] },
    { id: "3", amountCents: 24000, currency: "USD", payerId: "lin", participantIds: ["me", "lin", "zhe"] },
  ];
  const { byCurrency } = computeBalancesByCurrency(people, expenses);
  assert.equal(byCurrency.get("KRW").get("me"), 28000);
  assert.equal(byCurrency.get("USD").get("lin"), 24000);
  const usd = balancesInCurrency(byCurrency, people, "USD", rates);
  let s = 0;
  for (const v of usd.values()) s += v;
  assert.equal(s, 0);
  assert.equal(usd.get("me"), 2000 - 12000);
  const transfers = settle(usd);
  for (const v of applyTransfers(usd, transfers).values()) assert.equal(v, 0);
  assert.equal(shareOf(expenses[0], "lin"), 14000);
  assert.equal(shareOf(expenses[0], "nobody"), 0);
});

test("8 种货币：符号、小数位、输入解析", () => {
  assert.equal(formatMoney(123456, "EUR"), "€1,234.56");
  assert.equal(formatMoney(99950, "GBP"), "£999.50");
  assert.equal(formatMoney(1500, "JPY"), "JP¥1,500");
  assert.equal(formatMoney(1500, "CNY"), "¥15.00");
  assert.equal(formatMoney(300, "TWD"), "NT$300");
  assert.equal(formatMoney(8800, "HKD"), "HK$88.00");
  assert.equal(parseAmount("NT$1,200", "TWD"), 1200);
  assert.equal(parseAmount("12.5", "TWD"), null);
  assert.equal(parseAmount("€9.99", "EUR"), 999);
  assert.equal(parseAmount("JP¥1500", "JPY"), 1500);
  assert.equal(parseAmount("-5", "USD"), null);
});

test("8 种货币混在一起：换算后总和为 0，结算后清零", () => {
  const rates = { USD: 1, EUR: 0.923, GBP: 0.77, KRW: 1318, JPY: 160.8, CNY: 6.66, TWD: 33, HKD: 7.84 };
  const people = ["a", "b", "c"].map((id) => ({ id, name: id }));
  const amounts = { USD: 4500, EUR: 3210, GBP: 1999, KRW: 42000, JPY: 3800, CNY: 25800, TWD: 990, HKD: 31050 };
  const expenses = Object.entries(amounts).map(([currency, amountCents], i) => ({
    id: String(i), amountCents, currency, payerId: people[i % 3].id, participantIds: people.map((p) => p.id),
  }));
  const { byCurrency } = computeBalancesByCurrency(people, expenses);
  assert.equal(byCurrency.size, 8);
  for (const target of Object.keys(rates)) {
    const bal = balancesInCurrency(byCurrency, people, target, rates);
    let s = 0;
    for (const v of bal.values()) s += v;
    assert.equal(s, 0);
    for (const v of applyTransfers(bal, settle(bal)).values()) assert.equal(v, 0);
  }
});
