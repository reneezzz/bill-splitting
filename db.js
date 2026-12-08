// 数据读写层。网页版是给朋友看着玩的演示版：
// 所有数据只存在这台设备的浏览器里（localStorage），不连任何服务器。
// 正式版是微信小程序（miniprogram/），数据存在微信云开发。

const KEY = "bill-splitting:db";

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    if (v && Array.isArray(v.bills)) return v;
  } catch {
    /* 读不到就从空的开始 */
  }
  return { bills: [], members: [], expenses: [] };
}

function localStore() {
  const uid = () => crypto.randomUUID();
  const now = () => new Date().toISOString();
  let state = load();
  const listeners = new Set();
  const clone = (x) => (x ? structuredClone(x) : x);
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* 浏览器不让存（比如无痕模式），就只在这次打开时有效 */
    }
    listeners.forEach((fn) => fn());
  };
  // 同一台设备开了两个标签页时，一边改了另一边也跟着刷新
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    state = load();
    listeners.forEach((fn) => fn());
  });

  return {
    mode: "local",
    async createBill(name) {
      const bill = { id: uid(), name, status: "active", settledAt: null, settlement: null, createdAt: now() };
      state.bills.push(bill);
      save();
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
      save();
    },
    async updateSettlement(billId, settlement) {
      state.bills.find((x) => x.id === billId).settlement = clone(settlement);
      save();
    },
    async listMembers(billId) {
      return clone(state.members.filter((m) => m.billId === billId));
    },
    async addMember(billId, name) {
      const m = { id: uid(), billId, name, createdAt: now() };
      state.members.push(m);
      save();
      return clone(m);
    },
    async listExpenses(billId) {
      return clone(state.expenses.filter((e) => e.billId === billId));
    },
    async addExpense(e) {
      state.expenses.push({ ...clone(e), id: uid(), createdAt: now(), updatedAt: now() });
      save();
    },
    async deleteExpense(id) {
      state.expenses = state.expenses.filter((e) => e.id !== id);
      save();
    },
    subscribe(_billId, onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

export async function openStore() {
  return localStore();
}
