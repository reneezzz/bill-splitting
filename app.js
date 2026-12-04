import { openStore } from "./db.js";
import { getRates } from "./rates.js";
import {
  CURRENCIES,
  CURRENCY_CODES,
  DEFAULT_CURRENCY,
  splitEvenly,
  shareOf,
  computeBalancesByCurrency,
  balancesInCurrency,
  settle,
  convert,
  parseAmount,
  formatMoney,
  formatMulti,
} from "./split.js";

const isDemo = new URLSearchParams(location.search).has("demo");
const app = document.getElementById("app");
let store;

// ================= 小工具 =================

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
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
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}

// 本机记住的东西：自己的名字、打开过的活动、在每个活动里“我”是哪位成员。
// 演示模式只存在内存里，不影响正式数据。
const memory = new Map();
const local = {
  get(key, fallback) {
    if (isDemo) return memory.has(key) ? memory.get(key) : fallback;
    try {
      const v = localStorage.getItem(`bill-splitting:${key}`);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    if (isDemo) return void memory.set(key, value);
    try {
      localStorage.setItem(`bill-splitting:${key}`, JSON.stringify(value));
    } catch {
      /* 浏览器不让存就算了 */
    }
  },
};
const myName = () => local.get("name", "");
const myIdIn = (billId) => local.get(`me:${billId}`, null);
function rememberBill(billId) {
  const ids = local.get("bills", []).filter((id) => id !== billId);
  ids.unshift(billId);
  local.set("bills", ids.slice(0, 50));
}
function forgetBill(billId) {
  local.set("bills", local.get("bills", []).filter((id) => id !== billId));
}

// ================= 路由 =================

function urlFor(params = {}) {
  const u = new URL(location.href);
  u.search = "";
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (isDemo) u.searchParams.set("demo", "");
  return u.pathname + u.search.replace(/=(&|$)/g, "$1");
}
function go(params, { replace = false } = {}) {
  const url = urlFor(params);
  replace ? history.replaceState(null, "", url) : history.pushState(null, "", url);
  route();
}
function link(params, attrs, ...children) {
  const href = urlFor(params);
  return h("a", { ...attrs, href, onclick: (e) => {
    if (e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    go(params);
  } }, ...children);
}
window.addEventListener("popstate", () => route());

let cleanup = () => {};
async function route() {
  cleanup();
  cleanup = () => {};
  closeOverlay();
  window.scrollTo(0, 0);
  const p = new URLSearchParams(location.search);
  if (!myName()) return renderName();
  if (p.has("b")) return renderDetail(p.get("b"));
  if (p.has("new")) return renderNew();
  return renderHome(p.get("tab") === "activities" ? "activities" : "home");
}

// ================= 头像与名字 =================

const AVATAR_COLORS = ["var(--sunk)", "var(--yellow)", "var(--green-light)"];
function avatarText(name) {
  const s = [...String(name).trim()];
  if (!s.length) return "?";
  // 中文名取最后一个字（小林 → 林），英文名取首字母
  return /[一-鿿]/.test(s[s.length - 1]) ? s[s.length - 1] : s[0].toUpperCase();
}
function avatar(member, members, meId) {
  if (member.id === meId) return h("div", { class: "avatar", style: "background: var(--green)" }, "你");
  const others = members.filter((m) => m.id !== meId);
  const i = Math.max(0, others.findIndex((m) => m.id === member.id));
  return h("div", { class: "avatar", style: `background: ${AVATAR_COLORS[i % AVATAR_COLORS.length]}`, title: member.name }, avatarText(member.name));
}
function nameOf(id, members, meId) {
  if (id === meId) return "你";
  return members.find((m) => m.id === id)?.name ?? "（已删除）";
}

// ================= 弹层 / 弹窗 =================

let overlayEl = null;
function closeOverlay() {
  if (overlayEl) {
    overlayEl.remove();
    overlayEl = null;
    document.body.style.overflow = "";
  }
}
function openSheet(...children) {
  closeOverlay();
  overlayEl = h(
    "div",
    { class: "overlay", role: "dialog", "aria-modal": "true" },
    h("button", { class: "mask", "aria-label": "关闭", onclick: closeOverlay }),
    h("div", { class: "sheet" }, h("div", { class: "handle" }), ...children),
  );
  document.body.append(overlayEl);
  document.body.style.overflow = "hidden";
  return overlayEl;
}
function openDialog({ title, text, confirmLabel, confirmClass = "btn-primary", cancelLabel, onConfirm }) {
  closeOverlay();
  const confirmBtn = h("button", { class: `btn ${confirmClass}`, type: "button" }, confirmLabel);
  confirmBtn.addEventListener("click", async () => {
    confirmBtn.disabled = true;
    try {
      await onConfirm();
      closeOverlay();
    } catch (err) {
      confirmBtn.disabled = false;
      toast(`操作失败：${err.message}`, "error");
    }
  });
  overlayEl = h(
    "div",
    { class: "overlay center", role: "alertdialog", "aria-modal": "true" },
    h("button", { class: "mask", "aria-label": "关闭", onclick: closeOverlay }),
    h(
      "div",
      { class: "dialog" },
      h("h2", {}, title),
      text ? h("p", {}, text) : null,
      confirmBtn,
      h("button", { class: "btn", type: "button", onclick: closeOverlay }, cancelLabel),
    ),
  );
  document.body.append(overlayEl);
  document.body.style.overflow = "hidden";
}
document.addEventListener("keydown", (e) => e.key === "Escape" && closeOverlay());

function sheetHead(title) {
  return h("div", { class: "sheet-head" }, h("h2", {}, title), h("button", { class: "text-btn", type: "button", onclick: closeOverlay }, "取消"));
}

// ================= 00 设置名字 =================

function renderName() {
  document.title = "分账";
  const input = h("input", { class: "input tall", maxlength: 30, placeholder: "输入你的名字", "aria-label": "你的名字", autocomplete: "nickname" });
  const btn = h("button", { class: "btn btn-primary", type: "submit", disabled: true }, "开始使用");
  input.addEventListener("input", () => (btn.disabled = !input.value.trim()));
  const form = h(
    "form",
    { class: "screen name-screen", onsubmit: (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      local.set("name", name);
      route();
    } },
    h(
      "div",
      { class: "content" },
      h("h1", {}, "先取个名字"),
      h("label", { class: "field" }, h("span", { class: "field-label" }, "你的名字"), input),
      h("div", { class: "spacer" }),
      btn,
    ),
  );
  app.replaceChildren(form);
  input.focus();
}

// ================= 计算：某个活动里“我”的情况 =================

let ratesCache = null;
async function rates() {
  if (!ratesCache) ratesCache = await getRates();
  return ratesCache.rates;
}

function analyze({ bill, members, expenses }, meId, r) {
  const settledInfo = bill.status === "settled" && bill.settlement;
  const byCur = new Map();
  for (const e of expenses) byCur.set(e.currency, (byCur.get(e.currency) || 0) + e.amountCents);
  const myShares = new Map();
  for (const e of expenses) {
    const s = shareOf(e, meId);
    if (s) myShares.set(e.currency, (myShares.get(e.currency) || 0) + s);
  }

  // 我还要付给谁（统一换成美元显示在首页）
  let owe = [];
  let net = 0;
  if (settledInfo) {
    const { base, rates: sr, transfers } = bill.settlement;
    owe = transfers
      .filter((t) => t.from === meId && !t.paid)
      .map((t) => ({ to: t.to, usd: convert(t.amount, base, "USD", sr) }));
    net = -owe.reduce((s, x) => s + x.usd, 0);
  } else if (meId) {
    const { byCurrency } = computeBalancesByCurrency(members, expenses);
    const usd = balancesInCurrency(byCurrency, members, "USD", r);
    net = usd.get(meId) || 0;
    owe = settle(usd).filter((t) => t.from === meId).map((t) => ({ to: t.to, usd: t.amountCents }));
  }
  return { byCur, myShares, owe, net };
}

// ================= 01 首页 / 活动 =================

async function renderHome(tab) {
  document.title = "分账";
  const filter = local.get("homeFilter", "active");
  app.replaceChildren(h("div", { class: "screen" }, h("p", { class: "loading" }, "加载中…")));

  let items = [];
  let r = { USD: 1, CNY: 7.1, KRW: 1400 };
  try {
    const ids = local.get("bills", []);
    [items, r] = await Promise.all([store.listBills(ids), rates()]);
    // 已经被删掉的活动从本机列表里去掉
    const found = new Set(items.map((x) => x.bill.id));
    ids.filter((id) => !found.has(id)).forEach(forgetBill);
    const order = new Map(ids.map((id, i) => [id, i]));
    items.sort((a, b) => order.get(a.bill.id) - order.get(b.bill.id));
  } catch (err) {
    toast(`读取失败：${err.message}`, "error");
  }

  const rows = items.map((it) => ({ ...it, meId: myIdIn(it.bill.id), ...analyze(it, myIdIn(it.bill.id), r) }));
  const owing = rows.flatMap((x) => x.owe.map((o) => ({ ...o, item: x })));
  const totalOwe = owing.reduce((s, o) => s + o.usd, 0);

  const debtCard = h(
    "section",
    { class: `debt-card${owing.length ? " has-rows" : ""}` },
    h("div", { class: "head" }, h("img", { src: "assets/coin.png", alt: "" }), "你现在还需要付"),
    h("p", { class: "total num" }, formatMoney(totalOwe, "USD")),
    owing.flatMap((o) => {
      const to = o.item.members.find((m) => m.id === o.to) || { id: o.to, name: "?" };
      return [
        h("div", { class: "divider" }),
        link(
          { b: o.item.bill.id },
          { class: "debt-row" },
          avatar(to, o.item.members, o.item.meId),
          h("div", { class: "text" }, h("p", { class: "who" }, `给 ${to.name}`), h("p", { class: "sub12" }, o.item.bill.name)),
          h("p", { class: "amt num" }, formatMoney(o.usd, "USD")),
        ),
      ];
    }),
  );

  const list = h("div");
  const countEl = h("p", { class: "sub12" });
  const seg = h("div", { class: "segmented", role: "tablist" });

  function card(x) {
    const settled = x.bill.status === "settled";
    const people = `${x.members.length} 人`;
    let totalText;
    let mine;
    if (settled && x.bill.settlement) {
      const { base, rates: sr } = x.bill.settlement;
      let t = 0;
      for (const [c, v] of x.byCur) t += convert(v, c, base, sr);
      let m = 0;
      for (const [c, v] of x.myShares) m += convert(v, c, base, sr);
      totalText = formatMoney(t, base);
      mine = h("div", { class: "kv" }, h("p", { class: "sub12" }, "你的分摊"), h("p", { class: "num" }, formatMoney(m, base)));
    } else {
      totalText = formatMulti(x.byCur);
      const owes = x.net < 0;
      mine = h(
        "div",
        { class: "kv" },
        h("p", { class: "sub12" }, x.net > 0 ? "你应收" : "你的暂计"),
        h("p", { class: `num ${owes ? "orange" : x.net > 0 ? "green-dark" : ""}` }, formatMoney(Math.abs(x.net), "USD")),
      );
    }
    return link(
      { b: x.bill.id },
      { class: "activity-card" },
      h("span", { class: `tag ${settled ? "tag-settled" : "tag-active"}` }, settled ? "已结算" : "进行中"),
      h("p", { class: "name" }, x.bill.name),
      h("p", { class: "sub12" }, settled ? `${people} · 已封存` : `${people} · ${x.expenses.length} 笔支出`),
      h("div", { class: "divider" }),
      h("div", { class: "kv" }, h("p", { class: "sub12" }, "总支出"), h("p", { class: "num" }, totalText)),
      mine,
    );
  }

  function draw(which) {
    local.set("homeFilter", which);
    const shown = rows.filter((x) => (which === "settled" ? x.bill.status === "settled" : x.bill.status !== "settled"));
    countEl.textContent = which === "settled" ? `${shown.length} 个已结算` : `${shown.length} 个进行中`;
    seg.replaceChildren(
      h("button", { type: "button", role: "tab", class: which === "active" ? "on" : "", "aria-selected": String(which === "active"), onclick: () => draw("active") }, "进行中"),
      h("button", { type: "button", role: "tab", class: which === "settled" ? "on" : "", "aria-selected": String(which === "settled"), onclick: () => draw("settled") }, "已结算"),
    );
    list.className = tab === "activities" ? "card-list" : "card-scroll";
    list.replaceChildren(...(shown.length ? shown.map(card) : [h("div", { class: "empty", style: "flex:1" }, which === "settled" ? "还没有已结算的活动" : "还没有活动")]));
  }
  draw(filter);

  const screen = h(
    "div",
    { class: "screen" },
    h("header", { class: "titlebar" }, h("h1", {}, tab === "activities" ? "活动" : "首页")),
    h(
      "main",
      { class: "content has-nav" },
      tab === "home" ? debtCard : null,
      h("div", { class: "section-head" }, h("h2", { class: "big" }, "我的活动"), countEl),
      seg,
      list,
    ),
    h(
      "nav",
      { class: "bottom-nav" },
      link({}, { class: `nav-item${tab === "home" ? " on" : ""}` }, h("img", { src: "assets/icon-home.png", alt: "" }), "首页"),
      link({ new: "" }, { class: "fab", "aria-label": "新建活动" }, "+"),
      link({ tab: "activities" }, { class: `nav-item${tab === "activities" ? " on" : ""}` }, h("img", { src: "assets/icon-activity.png", alt: "" }), "活动"),
    ),
  );
  app.replaceChildren(screen);
}

// ================= 07a 新建活动 =================

function renderNew() {
  document.title = "新建活动 · 分账";
  const input = h("input", { class: "input", maxlength: 60, placeholder: "比如：周末聚餐", "aria-label": "活动名称" });
  const btn = h("button", { class: "btn btn-primary", type: "submit", disabled: true }, "创建活动");
  input.addEventListener("input", () => (btn.disabled = !input.value.trim()));

  const form = h(
    "form",
    { class: "screen", onsubmit: async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      btn.disabled = true;
      try {
        const bill = await store.createBill(name);
        const me = await store.addMember(bill.id, myName());
        local.set(`me:${bill.id}`, me.id);
        rememberBill(bill.id);
        go({ b: bill.id }, { replace: true });
      } catch (err) {
        btn.disabled = false;
        toast(`创建失败：${err.message}`, "error");
      }
    } },
    h("header", { class: "titlebar" }, link({}, { class: "icon-btn", "aria-label": "返回" }, "←"), h("h1", {}, "新建活动")),
    h("main", { class: "content" }, h("label", { class: "field" }, h("span", { class: "field-label" }, "活动名称"), input)),
    h("div", { class: "bottom-bar" }, btn),
  );
  app.replaceChildren(form);
  input.focus();
}

// ================= 02 活动详情 =================

async function renderDetail(billId) {
  app.replaceChildren(h("div", { class: "screen" }, h("p", { class: "loading" }, "加载中…")));

  const state = { bill: null, members: [], expenses: [], meId: null, display: null, showCurrencies: false };

  async function load() {
    const [bill, members, expenses] = await Promise.all([store.getBill(billId), store.listMembers(billId), store.listExpenses(billId)]);
    state.bill = bill;
    state.members = members;
    state.expenses = expenses.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  try {
    await load();
  } catch (err) {
    app.replaceChildren(h("div", { class: "screen" }, h("p", { class: "loading" }, `读取失败：${err.message}`)));
    return;
  }
  if (!state.bill) {
    forgetBill(billId);
    app.replaceChildren(
      h(
        "div",
        { class: "screen" },
        h("header", { class: "titlebar" }, link({}, { class: "icon-btn", "aria-label": "返回" }, "←"), h("h1", {}, "活动详情")),
        h("main", { class: "content" }, h("div", { class: "empty" }, "找不到这个活动，链接可能不完整")),
      ),
    );
    return;
  }

  // 找到“我”：先看本机记录，再按名字找；进行中的活动里找不到就把我加进去
  rememberBill(billId);
  let meId = myIdIn(billId);
  if (!state.members.some((m) => m.id === meId)) {
    const same = state.members.find((m) => m.name === myName());
    if (same) meId = same.id;
    else if (state.bill.status !== "settled") {
      try {
        const me = await store.addMember(billId, myName());
        state.members.push(me);
        meId = me.id;
        toast(`已用「${myName()}」加入这个活动`);
      } catch (err) {
        toast(`加入失败：${err.message}`, "error");
        meId = null;
      }
    } else meId = null;
    if (meId) local.set(`me:${billId}`, meId);
  }
  state.meId = meId;

  function draw() {
    const { bill, members, expenses } = state;
    const settled = bill.status === "settled";
    document.title = `${bill.name} · 分账`;

    const byCur = new Map();
    const mine = new Map();
    for (const e of expenses) {
      byCur.set(e.currency, (byCur.get(e.currency) || 0) + e.amountCents);
      const s = shareOf(e, state.meId);
      if (s) mine.set(e.currency, (mine.get(e.currency) || 0) + s);
    }
    const multi = byCur.size > 1;

    // 标题区
    let statusLine;
    if (settled) {
      const st = bill.settlement;
      const disp = state.display || st?.base || DEFAULT_CURRENCY;
      let total = 0;
      if (st) for (const [c, v] of byCur) total += convert(v, c, disp, st.rates);
      statusLine = [h("span", { class: "tag tag-settled" }, "已结算"), `已封存 · ${members.length} 人 · 总支出 ${st ? formatMoney(total, disp) : formatMulti(byCur)}`];
    } else {
      statusLine = [h("span", { class: "tag tag-active" }, "进行中"), `${members.length} 人参与`];
    }

    const parts = [
      h("div", { class: "intro" }, h("h2", {}, bill.name), h("div", { class: "status" }, statusLine)),
    ];

    if (!settled) {
      parts.push(
        h(
          "div",
          { class: "people" },
          [...members].sort((a, b) => (a.id === state.meId ? -1 : b.id === state.meId ? 1 : 0)).map((m) => avatar(m, members, state.meId)),
          h("button", { class: "dashed-btn", type: "button", onclick: openAddMember }, "+ 添加成员"),
        ),
        h(
          "section",
          { class: `summary${multi ? " stacked" : ""}` },
          h("div", {}, h("p", { class: "k" }, "总支出"), h("p", { class: "total num" }, formatMulti(byCur))),
          h("div", {}, h("p", { class: "k" }, "我的分摊"), h("p", { class: "mine num" }, formatMulti(mine, [...byCur.keys()][0]))),
        ),
      );
    } else {
      parts.push(...settlementSection());
    }

    parts.push(
      h("div", { class: "section-head" }, h("h2", { class: settled ? "dim" : "" }, "活动支出"), h("p", { class: "sub12" }, `${expenses.length} 笔`)),
      expenses.length
        ? h("div", { class: "expense-list" }, expenses.map((e) => expenseRow(e, settled)))
        : h("div", { class: "empty" }, "还没有支出"),
    );

    const screen = h(
      "div",
      { class: "screen" },
      h(
        "header",
        { class: "titlebar" },
        link({}, { class: "icon-btn", "aria-label": "返回" }, "←"),
        h("h1", {}, "活动详情"),
        h("button", { class: "currency-btn", type: "button", onclick: share, style: "font-family: var(--font-cn)" }, "分享链接"),
      ),
      h("main", { class: "content" }, parts),
      settled
        ? null
        : h(
            "div",
            { class: "bottom-bar" },
            h("button", { class: "btn btn-primary", type: "button", onclick: () => openExpense() }, "+ 记一笔"),
            h("button", { class: "btn", type: "button", onclick: confirmSettle }, "结算活动"),
          ),
    );
    app.replaceChildren(screen);
  }

  function expenseRow(e, settled) {
    const { members } = state;
    const n = new Set(e.participantIds).size;
    const myShare = shareOf(e, state.meId);
    const left = h(
      "div",
      { class: "left" },
      h("p", { class: "title" }, e.title),
      h("p", { class: "sub12" }, `${nameOf(e.payerId, members, state.meId)} 垫付 · ${n} 人均分`),
    );
    const right = h(
      "div",
      { class: "right" },
      h("p", { class: "amt num" }, formatMoney(e.amountCents, e.currency)),
      h("p", { class: "sub12" }, e.participantIds.includes(state.meId) ? `你分摊 ${formatMoney(myShare, e.currency)}` : "你不分摊"),
    );
    if (settled) return h("div", { class: "expense-row sunk" }, left, right);
    return h(
      "div",
      { class: "expense-row" },
      h("button", { class: "open", type: "button", "aria-label": `修改 ${e.title}`, onclick: () => openExpense(e) }, left, right),
      h("button", { class: "del-btn", type: "button", "aria-label": `删除 ${e.title}`, onclick: () => confirmDelete(e) }, "×"),
    );
  }

  // ---------- 结算后 ----------
  function settlementSection() {
    const st = state.bill.settlement;
    if (!st) return [h("div", { class: "empty" }, "结算数据缺失")];
    const disp = state.display || st.base;
    const { members } = state;

    const currencyBtn = h(
      "button",
      { class: "currency-btn", type: "button", "aria-expanded": String(state.showCurrencies), onclick: () => {
        state.showCurrencies = !state.showCurrencies;
        draw();
      } },
      disp,
      h("span", { class: "caret" }, "▾"),
    );
    const anchor = h(
      "div",
      { class: "anchor" },
      currencyBtn,
      state.showCurrencies
        ? h(
            "div",
            { class: "currency-list" },
            CURRENCY_CODES.map((c) =>
              h(
                "button",
                { type: "button", class: c === disp ? "on" : "", onclick: () => {
                  state.display = c;
                  state.showCurrencies = false;
                  local.set(`display:${billId}`, c);
                  draw();
                } },
                h("span", { class: "code" }, c),
                h("span", { class: "cname" }, CURRENCIES[c].name),
              ),
            ),
          )
        : null,
    );

    const out = [h("div", { class: "section-head" }, h("h2", {}, "最后需要这样付款"), anchor)];
    if (disp !== st.base) {
      const one = 10 ** CURRENCIES[st.base].decimals;
      const x = st.rates[disp] / st.rates[st.base];
      const d = rateDigits(x);
      const rate = x.toLocaleString("en-US", { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d });
      out.push(
        h("p", { class: "rate-note" }, `结算时汇率  ${formatMoney(one, st.base).replace(/\.0+$/, "")} = ${CURRENCIES[disp].symbol}${rate}${st.estimated ? "（估计值）" : ""}`),
      );
    }
    if (!st.transfers.length) {
      out.push(h("div", { class: "empty" }, "大家已经两清了"));
    }
    st.transfers.forEach((t, i) => {
      const amount = convert(t.amount, st.base, disp, st.rates);
      out.push(
        h(
          "div",
          { class: `transfer${t.paid ? " paid" : ""}` },
          h(
            "div",
            { class: "info" },
            h("span", {}, nameOf(t.from, members, state.meId)),
            h("span", { class: "arrow" }, "→"),
            h("span", {}, nameOf(t.to, members, state.meId)),
            h("span", { class: "amt num" }, formatMoney(amount, disp)),
          ),
          h(
            "button",
            { class: `btn btn-sm ${t.paid ? "" : "btn-primary"}`, type: "button", "aria-pressed": String(!!t.paid), onclick: (ev) => markPaid(i, !t.paid, ev.currentTarget) },
            t.paid ? "✓ 已付" : "标记已付",
          ),
        ),
      );
    });
    return out;
  }

  function rateDigits(x) {
    return x >= 100 ? 0 : x >= 1 ? 2 : 4;
  }

  async function markPaid(index, paid, btn) {
    btn.disabled = true;
    try {
      const fresh = await store.getBill(billId);
      const st = structuredClone(fresh.settlement);
      st.transfers[index].paid = paid;
      await store.updateSettlement(billId, st);
      state.bill = { ...fresh, settlement: st };
      draw();
      if (paid) toast("已标记为已付");
    } catch (err) {
      btn.disabled = false;
      toast(`操作失败：${err.message}`, "error");
    }
  }

  // ---------- 分享 ----------
  async function share() {
    const url = location.origin + urlFor({ b: billId });
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ title: state.bill.name, text: `一起来记账：${state.bill.name}`, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast("链接已复制，发给朋友就能一起记账");
      }
    } catch (err) {
      if (err?.name !== "AbortError") prompt("复制这个链接发给朋友：", url);
    }
  }

  // ---------- 10 添加成员 ----------
  function openAddMember() {
    const input = h("input", { class: "input", maxlength: 30, placeholder: "输入名字", "aria-label": "名字" });
    const btn = h("button", { class: "btn btn-primary", type: "submit", disabled: true }, "添加");
    input.addEventListener("input", () => (btn.disabled = !input.value.trim()));
    openSheet(
      sheetHead("添加成员"),
      h(
        "form",
        { style: "display:contents", onsubmit: async (e) => {
          e.preventDefault();
          const name = input.value.trim();
          if (!name) return;
          if (state.members.some((m) => m.name === name)) return toast("已经有同名的人了，换个名字吧", "error");
          btn.disabled = true;
          try {
            const m = await store.addMember(billId, name);
            if (!state.members.some((x) => x.id === m.id)) state.members.push(m);
            closeOverlay();
            draw();
          } catch (err) {
            btn.disabled = false;
            toast(`添加失败：${err.message}`, "error");
          }
        } },
        h("label", { class: "field" }, h("span", { class: "field-label" }, "名字"), input),
        btn,
      ),
    );
    input.focus();
  }

  // ---------- 04 记一笔 / 修改 ----------
  function openExpense(existing) {
    const { members } = state;
    // 默认货币：修改时用原来的；新记一笔用这个活动最近一笔的货币；都没有就用美元
    let currency = existing?.currency || state.expenses[0]?.currency || DEFAULT_CURRENCY;
    let showList = false;
    let selected = new Set(existing ? existing.participantIds : members.map((m) => m.id));

    const amountInput = h("input", {
      inputmode: "decimal",
      placeholder: "0.00",
      "aria-label": "金额",
      value: existing ? formatMoney(existing.amountCents, existing.currency).replace(/[^\d.]/g, "") : null,
    });
    const curBtn = h("button", { class: "currency-btn", type: "button", "aria-label": "选择货币" });
    const curList = h("div", { class: "currency-list", hidden: true });
    const titleInput = h("input", { class: "input", maxlength: 60, placeholder: "比如：晚饭", "aria-label": "花在什么上", value: existing?.title });
    const ordered = [...members].sort((a, b) => (a.id === state.meId ? -1 : b.id === state.meId ? 1 : 0));
    const payer = h(
      "select",
      { class: "input", "aria-label": "谁垫付的" },
      ordered.map((m) => h("option", { value: m.id }, m.id === state.meId ? "你" : m.name)),
    );
    payer.value = existing?.payerId || state.meId || ordered[0]?.id || "";
    const chips = h("div", { class: "chips" });
    const preview = h("p", { class: "hint-green" });
    const submit = h("button", { class: "btn btn-primary", type: "submit" }, existing ? "保存修改" : "添加这笔账");

    function drawCurrency() {
      curBtn.replaceChildren(currency, h("span", { class: "caret" }, "▾"));
      curBtn.setAttribute("aria-expanded", String(showList));
      curList.hidden = !showList;
      curList.replaceChildren(
        ...CURRENCY_CODES.map((c) =>
          h(
            "button",
            { type: "button", class: c === currency ? "on" : "", onclick: () => {
              currency = c;
              showList = false;
              drawCurrency();
              drawPreview();
              amountInput.focus();
            } },
            h("span", { class: "code" }, c),
            h("span", { class: "cname" }, CURRENCIES[c].name),
          ),
        ),
      );
      amountInput.placeholder = CURRENCIES[currency].decimals ? "0.00" : "0";
    }
    curBtn.addEventListener("click", () => {
      showList = !showList;
      drawCurrency();
    });

    function drawChips() {
      chips.replaceChildren(
        ...ordered.map((m) =>
          h(
            "button",
            { type: "button", class: `check-chip${selected.has(m.id) ? " on" : ""}`, "aria-pressed": String(selected.has(m.id)), onclick: () => {
              selected.has(m.id) ? selected.delete(m.id) : selected.add(m.id);
              drawChips();
              drawPreview();
            } },
            h("span", { class: "box" }),
            m.id === state.meId ? "你" : m.name,
          ),
        ),
      );
    }
    function drawPreview() {
      const amount = parseAmount(amountInput.value, currency);
      const n = selected.size;
      if (!amount || !n) return void (preview.textContent = n ? "" : "至少选一个人");
      const shares = splitEvenly(amount, n);
      const even = shares.every((s) => s === shares[0]);
      preview.textContent = `均分 · 每人 ${even ? "" : "约 "}${formatMoney(shares[n - 1], currency)}`;
    }
    amountInput.addEventListener("input", drawPreview);

    drawCurrency();
    drawChips();
    drawPreview();

    openSheet(
      sheetHead(existing ? "修改这笔账" : "记一笔"),
      h(
        "form",
        { style: "display:contents", novalidate: true, onsubmit: async (ev) => {
          ev.preventDefault();
          const amountCents = parseAmount(amountInput.value, currency);
          const title = titleInput.value.trim();
          const participantIds = ordered.filter((m) => selected.has(m.id)).map((m) => m.id);
          if (!amountCents) return toast(CURRENCIES[currency].decimals ? "金额要大于 0，最多两位小数" : "金额要是大于 0 的整数", "error");
          if (!title) return toast("写一下花在什么上", "error");
          if (!payer.value) return toast("选一下谁垫付的", "error");
          if (!participantIds.length) return toast("至少选一个人来分摊", "error");
          submit.disabled = true;
          try {
            const data = { billId, title, amountCents, currency, payerId: payer.value, participantIds };
            if (existing) await store.updateExpense(existing.id, data);
            else await store.addExpense(data);
            closeOverlay();
            await refresh();
            toast(existing ? "已修改" : "已记一笔");
          } catch (err) {
            submit.disabled = false;
            toast(`保存失败：${err.message}`, "error");
          }
        } },
        h(
          "div",
          { class: "field" },
          h("span", { class: "field-label" }, "金额"),
          h("div", { class: "amount-box" }, amountInput, curBtn),
          curList,
        ),
        h("label", { class: "field" }, h("span", { class: "field-label" }, "花在什么上"), titleInput),
        h("label", { class: "field" }, h("span", { class: "field-label" }, "谁垫付的"), h("div", { class: "select-wrap" }, payer)),
        h("div", { class: "field", style: "gap:8px" }, h("span", { class: "field-label" }, "谁需要分摊"), chips, preview),
        submit,
      ),
    );
    if (!existing) amountInput.focus();
  }

  // ---------- 11 删除确认 ----------
  function confirmDelete(e) {
    openDialog({
      title: "删除这笔账？",
      text: `${e.title} · ${formatMoney(e.amountCents, e.currency)}`,
      confirmLabel: "删除",
      confirmClass: "btn-danger",
      cancelLabel: "取消",
      onConfirm: async () => {
        await store.deleteExpense(e.id);
        await refresh();
      },
    });
  }

  // ---------- 05 确认结算 ----------
  function confirmSettle() {
    if (!state.expenses.length) return toast("还没有支出，不需要结算", "error");
    openDialog({
      title: "结算这个活动？",
      text: "结算后不能再添加支出",
      confirmLabel: "确认结算",
      cancelLabel: "再想想",
      onConfirm: async () => {
        await refresh();
        const { members, expenses } = state;
        const currencies = [...new Set(expenses.map((e) => e.currency))];
        const base = currencies.length === 1 ? currencies[0] : "USD";
        // 多种货币时取最新汇率；只有一种货币时也存一份汇率，方便结算后切换显示货币
        const fx = await getRates({ fresh: currencies.length > 1 });
        const { byCurrency } = computeBalancesByCurrency(members, expenses);
        const balances = balancesInCurrency(byCurrency, members, base, fx.rates);
        const transfers = settle(balances).map((t) => ({ from: t.from, to: t.to, amount: t.amountCents, paid: false }));
        await store.saveSettlement(billId, { base, rates: fx.rates, estimated: fx.estimated, transfers });
        state.display = base;
        await refresh();
      },
    });
  }

  async function refresh() {
    try {
      await load();
      if (!state.bill) return route();
      draw();
    } catch (err) {
      toast(`读取失败：${err.message}`, "error");
    }
  }

  state.display = local.get(`display:${billId}`, null);
  draw();

  // 别人改了数据就自动刷新（弹层打开时先不刷新，避免打断输入）
  let timer;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (overlayEl ? schedule() : refresh()), 300);
  };
  const unsubscribe = store.subscribe(billId, schedule);
  const onVisible = () => document.visibilityState === "visible" && schedule();
  document.addEventListener("visibilitychange", onVisible);
  cleanup = () => {
    clearTimeout(timer);
    unsubscribe();
    document.removeEventListener("visibilitychange", onVisible);
  };
}

// ================= 启动 =================

(async () => {
  try {
    store = await openStore({ demo: isDemo });
    await route();
  } catch (err) {
    app.replaceChildren(h("div", { class: "screen" }, h("p", { class: "loading" }, `出错了：${err.message}`)));
  }
})();
