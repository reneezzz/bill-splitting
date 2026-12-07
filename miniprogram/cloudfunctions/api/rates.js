// 在云函数里取最新汇率：1 美元等于多少其他货币。
// 先取 Frankfurter v2（汇总多家央行，含新台币），不行再取 open.er-api.com，都不行用估计值。

const https = require("https");

const FALLBACK = { USD: 1, EUR: 0.923, GBP: 0.77, KRW: 1318, JPY: 160.8, CNY: 6.66, TWD: 33.0, HKD: 7.84 };
const CODES = Object.keys(FALLBACK).filter((c) => c !== "USD");

function getJson(url, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: timeoutMs, headers: { "User-Agent": "fentan-xiaoben" } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

const SOURCES = [
  async () => {
    const list = await getJson(
      `https://api.frankfurter.dev/v2/rates?base=usd&quotes=${CODES.join(",").toLowerCase()}`,
    );
    const out = {};
    for (const x of list) out[x.quote] = x.rate;
    return out;
  },
  async () => (await getJson("https://open.er-api.com/v6/latest/USD")).rates,
];

async function fetchLatestRates() {
  for (const source of SOURCES) {
    try {
      const r = await source();
      if (CODES.every((c) => r[c] > 0)) {
        const rates = { USD: 1 };
        for (const c of CODES) rates[c] = r[c];
        return { rates, estimated: false };
      }
    } catch (e) {
      console.warn("汇率来源失败", e && e.message);
    }
  }
  return { rates: { ...FALLBACK }, estimated: true };
}

module.exports = { fetchLatestRates, FALLBACK };
