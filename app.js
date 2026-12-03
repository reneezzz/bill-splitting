import { openStore } from "./db.js";
import { CURRENCY } from "./config.js";
import { splitEvenly, computeBalances, settle, parseAmountToCents, formatCents } from "./split.js";

const params = new URLSearchParams(location.search);
const isDemo = params.has("demo");
const app = document.getElementById("app");
const money = (cents) => `${CURRENCY}${formatCents(cents)}`;

// ---------- 小工具 ----------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

let toastTimer;
function toast(message, kind = "info") {
  const t = document.getElementById("toast");
  t.textContent = message;
  t.className = kind;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3000);
}

// 删除这类操作：第一次点变成“确认删除？”，3 秒内再点一次才执行
function confirmButton(label, onConfirm) {
  let armed = false;
  let timer;
  const btn = el("button", { type: "button", class: "link danger" }, label);
  btn.addEventListener("click", async () => {
    if (!armed) {
      armed = true;
      btn.textContent = "确认删除？";
      timer = setTimeout(() => {
        armed = false;
        btn.textContent = label;
      }, 3000);
      return;
    }
    clearTimeout(timer);
    btn.disabled = true;
    await onConfirm();
  });
  return btn;
}

function billUrl(id) {
  const u = new URL(location.href);
  u.search = "";
  u.searchParams.set("b", id);
  if (isDemo) u.searchParams.set("demo", "");
  return u.toString().replace("demo=", "demo");
}

function timeLabel(iso) {
  const d = new Date(iso);
  return d.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

// 最近打开的账单，只存在本机
const RECENT_KEY = "bill-splitting:recent";
function loadRecent() {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY)) || [];
  } catch {
    return [];
  }
}
function rememberBill(bill) {
  if (isDemo) return;
  try {
    const list = loadRecent().filter((b) => b.id !== bill.id);
    list.unshift({ id: bill.id, name: bill.name });
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 10)));
  } catch {
    /* 浏览器不让存就算了 */
  }
}

// ---------- 首页 ----------

function renderHome(store) {
  app.replaceChildren(document.getElementById("home-tpl").content.cloneNode(true));
  document.title = "分账";

  const recent = loadRecent();
  if (recent.length && !isDemo) {
    document.getElementById("recent").hidden = false;
    document.getElementById("recent-list").replaceChildren(
      ...recent.map((b) => el("li", {}, el("a", { href: billUrl(b.id) }, b.name))),
    );
  }

  document.getElementById("new-bill").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const name = ev.target.name.value.trim();
    if (!name) return;
    const btn = ev.target.querySelector("button");
    btn.disabled = true;
    try {
      const bill = await store.createBill(name);
      if (store.mode === "demo") {
        // 演示模式的数据只在内存里，不能整页跳转
        history.pushState(null, "", billUrl(bill.id));
        await renderBill(store, bill.id);
      } else {
        location.href = billUrl(bill.id);
      }
    } catch (err) {
      btn.disabled = false;
      toast(`新建失败：${err.message}`, "error");
    }
  });
}

// ---------- 账单页 ----------

async function renderBill(store, billId) {
  let bill = await store.getBill(billId);
  if (!bill && isDemo) {
    // 演示模式刷新后数据会清空，直接再开一个
    bill = await store.createBill("演示账单");
    history.replaceState(null, "", billUrl(bill.id));
    billId = bill.id;
  }
  if (!bill) {
    app.replaceChildren(
      el("section", { class: "card stack" }, el("h1", {}, "找不到这个账单"), el("p", {}, "链接可能不完整。"), el("a", { href: "./" }, "回首页新建一个")),
    );
    return;
  }

  rememberBill(bill);
  app.replaceChildren(document.getElementById("bill-tpl").content.cloneNode(true));
  document.title = `${bill.name} · 分账`;
  document.getElementById("bill-title").textContent = bill.name;
  document.getElementById("demo-note").hidden = !isDemo;
  if (isDemo) app.querySelector(".back").setAttribute("href", "./?demo");

  const state = { members: [], expenses: [], editingId: null };
  const $ = (id) => document.getElementById(id);
  const form = $("expense-form");
  const nameOf = (id) => state.members.find((m) => m.id === id)?.name ?? "（已删除）";

  // 分享
  $("share").addEventListener("click", async () => {
    const url = billUrl(billId);
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ title: bill.name, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast("链接已复制，发给朋友就能一起记账");
      }
    } catch {
      prompt("复制这个链接发给朋友：", url);
    }
  });

  // 成员
  $("add-member").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const input = ev.target.name;
    const name = input.value.trim();
    if (!name) return;
    if (state.members.some((m) => m.name === name)) {
      toast("已经有同名的人了，换个名字吧", "error");
      return;
    }
    input.value = "";
    try {
      const m = await store.addMember(billId, name);
      if (!state.members.some((x) => x.id === m.id)) state.members.push(m);
      if (!state.editingId) selected.add(m.id);
      render();
    } catch (err) {
      toast(`添加失败：${err.message}`, "error");
    }
  });

  function renderMembers() {
    const list = $("member-list");
    if (!state.members.length) {
      list.replaceChildren(el("li", { class: "hint" }, "还没有人，先把一起分账的人加进来"));
      return;
    }
    list.replaceChildren(
      ...state.members.map((m) =>
        el(
          "li",
          { class: "chip" },
          m.name,
          el("button", {
            type: "button",
            class: "chip-x",
            "aria-label": `删除 ${m.name}`,
            onclick: async () => {
              const used = state.expenses.some((e) => e.payerId === m.id || e.participantIds.includes(m.id));
              if (used) {
                toast(`${m.name} 还在账目里，先删掉或修改相关账目`, "error");
                return;
              }
              try {
                await store.deleteMember(m.id);
                state.members = state.members.filter((x) => x.id !== m.id);
                render();
              } catch (err) {
                toast(`删除失败：${err.message}`, "error");
              }
            },
          }, "×"),
        ),
      ),
    );
  }

  // 记一笔 / 编辑
  let selected = new Set();

  function renderExpenseForm() {
    const payer = $("payer");
    const prev = payer.value;
    payer.replaceChildren(
      el("option", { value: "" }, "选择付款人"),
      ...state.members.map((m) => el("option", { value: m.id }, m.name)),
    );
    payer.value = state.members.some((m) => m.id === prev) ? prev : "";

    // 去掉已删除的人
    selected = new Set([...selected].filter((id) => state.members.some((m) => m.id === id)));

    $("participants").replaceChildren(
      ...state.members.map((m) =>
        el(
          "button",
          {
            type: "button",
            class: `chip toggle${selected.has(m.id) ? " on" : ""}`,
            "aria-pressed": selected.has(m.id) ? "true" : "false",
            onclick: () => {
              selected.has(m.id) ? selected.delete(m.id) : selected.add(m.id);
              renderExpenseForm();
            },
          },
          m.name,
        ),
      ),
    );
    if (!state.members.length) $("participants").replaceChildren(el("span", { class: "hint" }, "先在上面添加成员"));
    updatePreview();
  }

  function updatePreview() {
    const cents = parseAmountToCents(form.amount.value);
    const ids = state.members.filter((m) => selected.has(m.id)).map((m) => m.id);
    const p = $("share-preview");
    if (cents && ids.length) {
      const shares = splitEvenly(cents, ids.length);
      const same = shares.every((s) => s === shares[0]);
      p.textContent = same
        ? `${ids.length} 人平分，每人 ${money(shares[0])}`
        : `${ids.length} 人平分，每人约 ${money(shares[shares.length - 1])}（零头已分给前几位）`;
    } else {
      p.textContent = "";
    }
  }
  form.amount.addEventListener("input", updatePreview);

  $("select-all").addEventListener("click", () => {
    selected = new Set(state.members.map((m) => m.id));
    renderExpenseForm();
  });
  $("select-none").addEventListener("click", () => {
    selected = new Set();
    renderExpenseForm();
  });

  function resetForm() {
    state.editingId = null;
    form.reset();
    selected = new Set(state.members.map((m) => m.id));
    $("expense-form-title").textContent = "记一笔";
    $("save-expense").textContent = "保存";
    $("cancel-edit").hidden = true;
    renderExpenseForm();
  }
  $("cancel-edit").addEventListener("click", resetForm);

  function startEdit(e) {
    state.editingId = e.id;
    form.title.value = e.title;
    form.amount.value = formatCents(e.amountCents).replace(/,/g, "");
    $("payer").value = e.payerId;
    selected = new Set(e.participantIds);
    $("expense-form-title").textContent = "修改这笔账";
    $("save-expense").textContent = "保存修改";
    $("cancel-edit").hidden = false;
    renderExpenseForm();
    $("expense-card").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const title = form.title.value.trim();
    const amountCents = parseAmountToCents(form.amount.value);
    const payerId = $("payer").value;
    const participantIds = state.members.filter((m) => selected.has(m.id)).map((m) => m.id);

    if (!title) return toast("写一下花在哪了", "error");
    if (!amountCents) return toast("金额要大于 0，最多两位小数", "error");
    if (!payerId) return toast("选一下谁付的钱", "error");
    if (!participantIds.length) return toast("至少选一个人来分这笔钱", "error");

    const btn = $("save-expense");
    btn.disabled = true;
    try {
      const data = { billId, title, amountCents, payerId, participantIds };
      if (state.editingId) {
        await store.updateExpense(state.editingId, data);
        toast("已修改");
      } else {
        await store.addExpense(data);
        toast("已记一笔");
      }
      resetForm();
      await reload();
    } catch (err) {
      toast(`保存失败：${err.message}`, "error");
    } finally {
      btn.disabled = false;
    }
  });

  // 结算
  function renderSettlement() {
    const { balances, skipped } = computeBalances(state.members, state.expenses);
    const transfers = settle(balances);
    const list = $("transfers");

    if (!state.expenses.length) {
      list.replaceChildren(el("li", { class: "hint" }, "记了账以后，这里会算出谁转给谁多少钱"));
    } else if (!transfers.length) {
      list.replaceChildren(el("li", { class: "settled" }, "大家已经两清了"));
    } else {
      list.replaceChildren(
        ...transfers.map((t) =>
          el(
            "li",
            { class: "transfer" },
            el("span", { class: "who" }, nameOf(t.from), el("span", { class: "arrow" }, " → "), nameOf(t.to)),
            el("strong", {}, money(t.amountCents)),
          ),
        ),
      );
    }
    if (skipped.length) {
      list.append(el("li", { class: "hint" }, `有 ${skipped.length} 笔账涉及已删除的人，没有算进去`));
    }

    $("balances").replaceChildren(
      ...state.members.map((m) => {
        const c = balances.get(m.id) || 0;
        const text = c > 0 ? `应收 ${money(c)}` : c < 0 ? `应付 ${money(-c)}` : "两清";
        return el("li", { class: "between" }, el("span", {}, m.name), el("span", { class: c > 0 ? "pos" : c < 0 ? "neg" : "hint" }, text));
      }),
    );
  }

  // 账目记录
  function renderExpenses() {
    const total = state.expenses.reduce((s, e) => s + e.amountCents, 0);
    $("total").textContent = state.expenses.length ? `共 ${state.expenses.length} 笔，${money(total)}` : "";
    const list = $("expense-list");
    if (!state.expenses.length) {
      list.replaceChildren(el("li", { class: "hint" }, "还没有记账"));
      return;
    }
    list.replaceChildren(
      ...state.expenses.map((e) => {
        const everyone = state.members.length > 1 && e.participantIds.length === state.members.length;
        const who = everyone ? "所有人" : e.participantIds.map(nameOf).join("、");
        return el(
          "li",
          { class: `expense${state.editingId === e.id ? " editing" : ""}` },
          el(
            "div",
            { class: "between" },
            el("span", { class: "title" }, e.title),
            el("strong", {}, money(e.amountCents)),
          ),
          el("div", { class: "meta" }, `${nameOf(e.payerId)} 付款 · ${who}分 · ${timeLabel(e.createdAt)}`),
          el(
            "div",
            { class: "actions" },
            el("button", { type: "button", class: "link", onclick: () => startEdit(e) }, "编辑"),
            confirmButton("删除", async () => {
              try {
                await store.deleteExpense(e.id);
                if (state.editingId === e.id) resetForm();
                await reload();
              } catch (err) {
                toast(`删除失败：${err.message}`, "error");
              }
            }),
          ),
        );
      }),
    );
  }

  function render() {
    renderMembers();
    renderExpenseForm();
    renderSettlement();
    renderExpenses();
  }

  async function reload() {
    try {
      const [members, expenses, fresh] = await Promise.all([
        store.listMembers(billId),
        store.listExpenses(billId),
        store.getBill(billId),
      ]);
      // 新加入的人默认勾上（正在编辑某笔账时不动）
      const known = new Set(state.members.map((m) => m.id));
      if (!state.editingId) members.forEach((m) => !known.has(m.id) && selected.add(m.id));
      state.members = members;
      state.expenses = expenses;
      if (fresh && fresh.name !== bill.name) {
        bill = fresh;
        $("bill-title").textContent = bill.name;
      }
      render();
    } catch (err) {
      toast(`读取失败：${err.message}`, "error");
    }
  }

  // 别人改了数据就自动刷新（稍微等一下，合并连续的改动）
  let reloadTimer;
  const scheduleReload = () => {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(reload, 250);
  };
  store.subscribe(billId, scheduleReload);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") scheduleReload();
  });

  await reload();
}

// ---------- 启动 ----------

(async () => {
  try {
    const store = await openStore({ demo: isDemo });
    const billId = params.get("b");
    if (billId) await renderBill(store, billId);
    else renderHome(store);
  } catch (err) {
    app.replaceChildren(el("section", { class: "card stack" }, el("h1", {}, "出错了"), el("p", {}, err.message)));
  }
})();
