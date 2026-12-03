// 数据读写层。网页其余部分只通过这里拿数据，
// 以后换成小程序的云数据库时，只需要重写这个文件。
//
// 两种模式：
//   正常模式：连 Supabase，所有人共享数据
//   演示模式（网址加 ?demo）：数据只在当前页面里，刷新就没了，用来试界面

import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const fromMember = (r) => ({ id: r.id, billId: r.bill_id, name: r.name, createdAt: r.created_at });
const fromExpense = (r) => ({
  id: r.id,
  billId: r.bill_id,
  title: r.title,
  amountCents: Number(r.amount_cents),
  payerId: r.payer_id,
  participantIds: r.participant_ids || [],
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function supabaseStore() {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

  const check = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data;
  };

  return {
    mode: "live",
    async createBill(name) {
      return check(await sb.from("bills").insert({ name }).select().single());
    },
    async getBill(id) {
      return check(await sb.from("bills").select().eq("id", id).maybeSingle());
    },
    async renameBill(id, name) {
      check(await sb.from("bills").update({ name }).eq("id", id));
    },
    async listMembers(billId) {
      const rows = check(await sb.from("members").select().eq("bill_id", billId).order("created_at"));
      return rows.map(fromMember);
    },
    async addMember(billId, name) {
      return fromMember(check(await sb.from("members").insert({ bill_id: billId, name }).select().single()));
    },
    async deleteMember(id) {
      check(await sb.from("members").delete().eq("id", id));
    },
    async listExpenses(billId) {
      const rows = check(
        await sb.from("expenses").select().eq("bill_id", billId).order("created_at", { ascending: false }),
      );
      return rows.map(fromExpense);
    },
    async addExpense(e) {
      check(
        await sb.from("expenses").insert({
          bill_id: e.billId,
          title: e.title,
          amount_cents: e.amountCents,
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
        .on("postgres_changes", { event: "*", schema: "public", table: "members", filter: `bill_id=eq.${billId}` }, onChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "expenses", filter: `bill_id=eq.${billId}` }, onChange)
        // 删除事件不带 bill_id，单独监听后由页面自己重新拉取
        .on("postgres_changes", { event: "DELETE", schema: "public", table: "expenses" }, onChange)
        .on("postgres_changes", { event: "DELETE", schema: "public", table: "members" }, onChange)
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

  return {
    mode: "demo",
    async createBill(name) {
      const bill = { id: uid(), name, created_at: now() };
      state.bills.push(bill);
      return bill;
    },
    async getBill(id) {
      return state.bills.find((b) => b.id === id) || null;
    },
    async renameBill(id, name) {
      const b = state.bills.find((x) => x.id === id);
      if (b) b.name = name;
      changed();
    },
    async listMembers(billId) {
      return state.members.filter((m) => m.billId === billId);
    },
    async addMember(billId, name) {
      const m = { id: uid(), billId, name, createdAt: now() };
      state.members.push(m);
      changed();
      return m;
    },
    async deleteMember(id) {
      state.members = state.members.filter((m) => m.id !== id);
      changed();
    },
    async listExpenses(billId) {
      return state.expenses.filter((e) => e.billId === billId).slice().reverse();
    },
    async addExpense(e) {
      state.expenses.push({ ...e, id: uid(), createdAt: now(), updatedAt: now() });
      changed();
    },
    async updateExpense(id, e) {
      const i = state.expenses.findIndex((x) => x.id === id);
      if (i >= 0) state.expenses[i] = { ...state.expenses[i], ...e, updatedAt: now() };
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
