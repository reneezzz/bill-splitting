// 汇率：1 美元等于多少其他货币。
// 先从免费的公开接口取最新汇率，取不到就用缓存，再取不到就用下面的估计值。

// 两个接口都取不到时才用的估计值（2026-12-07 的实际汇率附近），页面上会标"估计值"
const FALLBACK = { USD: 1, EUR: 0.923, GBP: 0.770, KRW: 1318, JPY: 160.8, CNY: 6.66, TWD: 33.0, HKD: 7.84 };
const CODES = Object.keys(FALLBACK).filter((c) => c !== "USD");
const CACHE_KEY = "bill-splitting:rates";
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY));
  } catch {
    return null;
  }
}

function writeCache(value) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(value));
  } catch {
    /* 存不了就算了 */
  }
}

async function fetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const SOURCES = [
  // Frankfurter v2：汇总多家央行的数据，包括新台币（v1 只有欧洲央行，没有新台币）
  async () => {
    const list = await fetchJson(`https://api.frankfurter.dev/v2/rates?base=usd&quotes=${CODES.join(",").toLowerCase()}`);
    return Object.fromEntries(list.map((x) => [x.quote, x.rate]));
  },
  async () => {
    const d = await fetchJson("https://open.er-api.com/v6/latest/USD");
    return d.rates;
  },
];

/**
 * 返回 { rates: { USD: 1, EUR, GBP, ... }, estimated: 是否为估计值 }
 */
export async function getRates({ fresh = false } = {}) {
  const cached = readCache();
  if (!fresh && cached && Date.now() - cached.at < MAX_AGE_MS) {
    return { rates: cached.rates, estimated: false };
  }
  for (const source of SOURCES) {
    try {
      const r = await source();
      if (CODES.every((c) => r[c] > 0)) {
        const rates = { USD: 1, ...Object.fromEntries(CODES.map((c) => [c, r[c]])) };
        writeCache({ at: Date.now(), rates });
        return { rates, estimated: false };
      }
    } catch {
      /* 换下一个来源 */
    }
  }
  if (cached) return { rates: cached.rates, estimated: false };
  return { rates: { ...FALLBACK }, estimated: true };
}
