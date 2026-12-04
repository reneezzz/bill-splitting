// 数据读写层。网页其余部分只通过这里拿数据，
// 以后换成小程序的云数据库时，只需要重写这个文件。
//
// 两种模式：
//   正常模式：连 Supabase，所有人共享数据
//   演示模式（网址加 ?demo）：数据只在当前页面里，刷新就没了，用来试界面

import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const fromBill = (r) =>
  r && {
    id: r.id,
    name: r.name,
    status: r.status || "active",
    settledAt: r.settled_at || null,
    settlement: r.settlement || null,
    createdAt: r.created_at,
  };
const fromMember = (r) => ({ id: r.id, billId: r.bill_id, name: r.name, createdAt: r.created_at });
const fromExpense = (r) => ({
  id: r.id,
  billId: r.bill_id,
  title: r.title,
  amountCents: Number(r.amount_cents),
  currency: r.currency || "USD",
  payerId: r.payer_id,
  participantIds: r.participant_ids || [],
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const byCreated = (a, b) => String(a.createdAt).localeCompare(String(b.createdAt));

async function supabaseStore() {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
  const check = ({ data, error }) => {
    if (error) {
      const msg = `${error.code || ""} ${error.message || ""}`;
      // 表或字段不存在：数据库还没按 schema.sql 建好
      if (/PGRST205|PGRST204|42P01|42703|schema cache|does not exist/i.test(msg)) {
        throw new Error("数据库还没建好，请先在 Supabase 的 SQL Editor 里运行 schema.sql");
      }
      if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) {
        throw new Error("连不上数据库，请检查网络后再试");
      }
      throw new Error(error.message || "未知错误");
    }
    return data;
  };

  return {
    mode: "live",
    async createBill(name) {
      return fromBill(check(await sb.from("bills").insert({ name }).select().single()));
    },
    async getBill(id) {
      return fromBill(check(await sb.from("bills").select().eq("id", id).maybeSingle()));
    },
    async listBills(ids) {
      if (!ids.length) return [];
      const [bills, members, expenses] = await Promise.all([
        sb.from("bills").select().in("id", ids).then(check),
        sb.from("members").select().in("bill_id", ids).then(check),
        sb.from("expenses").select().in("bill_id", ids).then(check),
      ]);
      return bills.map((b) => ({
        bill: fromBill(b),
        members: members.filter((m) => m.bill_id === b.id).map(fromMember).sort(byCreated),
        expenses: expenses.filter((e) => e.bill_id === b.id).map(fromExpense).sort(byCreated),
      }));
    },
    async saveSettlement(billId, settlement) {
      check(
        await sb
          .from("bills")
          .update({ status: "settled", settled_at: new Date().toISOString(), settlement })
          .eq("id", billId),
      );
    },
    async updateSettlement(billId, settlement) {
      check(await sb.from("bills").update({ settlement }).eq("id", billId));
    },
    async listMembers(billId) {
      return check(await sb.from("members").select().eq("bill_id", billId).order("created_at")).map(fromMember);
    },
    async addMember(billId, name) {
      return fromMember(check(await sb.from("members").insert({ bill_id: billId, name }).select().single()));
    },
    async listExpenses(billId) {
      return check(await sb.from("expenses").select().eq("bill_id", billId).order("created_at")).map(fromExpense);
    },
    async addExpense(e) {
      check(
        await sb.from("expenses").insert({
          bill_id: e.billId,
          title: e.title,
          amount_cents: e.amountCents,
          currency: e.currency,
          payer_id: e.payerId,
          participant_ids: e.participantIds,
        }),
      );
    },
    async updateExpense(id, e) {
      check(
        await sb
          .from("expenses")
          .update({
            title: e.title,
            amount_cents: e.amountCents,
            currency: e.currency,
            payer_id: e.payerId,
            participant_ids: e.participantIds,
            updated_at: new Date().toISOString(),
          })
          .eq("id", id),
      );
    },
    async deleteExpense(id) {
      check(await sb.from("expenses").delete().eq("id", id));
    },
    subscribe(billId, onChange) {
      const channel = sb
        .channel(`bill-${billId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "bills", filter: `id=eq.${billId}` }, onChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "members", filter: `bill_id=eq.${billId}` }, onChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "expenses", filter: `bill_id=eq.${billId}` }, onChange)
        // 删除事件不带 bill_id，单独监听后由页面自己重新拉取
        .on("postgres_changes", { event: "DELETE", schema: "public", table: "expenses" }, onChange)
        .subscribe();
      return () => sb.removeChannel(channel);
    },
  };
}

function demoStore() {
  const uid = () => crypto.randomUUID();
  const now = () => new Date().toISOString();
  const state = { bills: [], members: [], expenses: [] };
  const listeners = new Set();
  const changed = () => listeners.forEach((fn) => fn());
  const clone = (x) => (x ? structuredClone(x) : x);

  return {
    mode: "demo",
    async createBill(name) {
      const bill = { id: uid(), name, status: "active", settledAt: null, settlement: null, createdAt: now() };
      state.bills.push(bill);
      return clone(bill);
    },
    async getBill(id) {
      return clone(state.bills.find((b) => b.id === id) || null);
    },
    async listBills(ids) {
      return state.bills
        .filter((b) => ids.includes(b.id))
        .map((b) => ({
          bill: clone(b),
          members: clone(state.members.filter((m) => m.billId === b.id)),
          expenses: clone(state.expenses.filter((e) => e.billId === b.id)),
        }));
    },
    async saveSettlement(billId, settlement) {
      const b = state.bills.find((x) => x.id === billId);
      Object.assign(b, { status: "settled", settledAt: now(), settlement: clone(settlement) });
      changed();
    },
    async updateSettlement(billId, settlement) {
      state.bills.find((x) => x.id === billId).settlement = clone(settlement);
      changed();
    },
    async listMembers(billId) {
      return clone(state.members.filter((m) => m.billId === billId));
    },
    async addMember(billId, name) {
      const m = { id: uid(), billId, name, createdAt: now() };
      state.members.push(m);
      changed();
      return clone(m);
    },
    async listExpenses(billId) {
      return clone(state.expenses.filter((e) => e.billId === billId));
    },
    async addExpense(e) {
      state.expenses.push({ ...clone(e), id: uid(), createdAt: now(), updatedAt: now() });
      changed();
    },
    async updateExpense(id, e) {
      const i = state.expenses.findIndex((x) => x.id === id);
      if (i >= 0) state.expenses[i] = { ...state.expenses[i], ...clone(e), updatedAt: now() };
      changed();
    },
    async deleteExpense(id) {
      state.expenses = state.expenses.filter((e) => e.id !== id);
      changed();
    },
    subscribe(_billId, onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

export async function openStore({ demo }) {
  return demo ? demoStore() : supabaseStore();
}
