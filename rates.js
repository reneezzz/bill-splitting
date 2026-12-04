// 汇率：1 美元等于多少其他货币。
// 先从免费的公开接口取最新汇率，取不到就用缓存，再取不到就用下面的估计值。

// 两个接口都取不到时才用的估计值（2026-12-03 的实际汇率附近），页面上会标"估计值"
const FALLBACK = { USD: 1, CNY: 6.66, KRW: 1320 };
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
  async () => {
    const d = await fetchJson("https://api.frankfurter.dev/v1/latest?base=USD&symbols=CNY,KRW");
    return { CNY: d.rates.CNY, KRW: d.rates.KRW };
  },
  async () => {
    const d = await fetchJson("https://open.er-api.com/v6/latest/USD");
    return { CNY: d.rates.CNY, KRW: d.rates.KRW };
  },
];

/**
 * 返回 { rates: { USD, CNY, KRW }, estimated: 是否为估计值 }
 */
export async function getRates({ fresh = false } = {}) {
  const cached = readCache();
  if (!fresh && cached && Date.now() - cached.at < MAX_AGE_MS) {
    return { rates: cached.rates, estimated: false };
  }
  for (const source of SOURCES) {
    try {
      const r = await source();
      if (r.CNY > 0 && r.KRW > 0) {
        const rates = { USD: 1, CNY: r.CNY, KRW: r.KRW };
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
