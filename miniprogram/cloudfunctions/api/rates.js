// 在云函数里取最新汇率：1 美元等于多少其他货币。
// 同时问 Frankfurter v2（汇总多家央行，含新台币）和 open.er-api.com，谁先回来用谁；
// 1.5 秒内都没回来就用估计值。云函数默认 3 秒超时，所以这里不能等太久。

const https = require("https");

const FALLBACK = { USD: 1, EUR: 0.923, GBP: 0.77, KRW: 1318, JPY: 160.8, CNY: 6.66, TWD: 33.0, HKD: 7.84 };
const CODES = Object.keys(FALLBACK).filter((c) => c !== "USD");

const DEADLINE_MS = 1500;

function getJson(url, timeoutMs = DEADLINE_MS) {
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

function fetchLatestRates() {
  return new Promise((resolve) => {
    let pending = SOURCES.length;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const fallback = () => finish({ rates: { ...FALLBACK }, estimated: true });
    const timer = setTimeout(() => {
      console.warn("汇率来源超时，用估计值");
      fallback();
    }, DEADLINE_MS + 100);
    for (const source of SOURCES) {
      source()
        .then((r) => {
          if (r && CODES.every((c) => r[c] > 0)) {
            const rates = { USD: 1 };
            for (const c of CODES) rates[c] = r[c];
            finish({ rates, estimated: false });
          } else {
            throw new Error("缺少货币");
          }
        })
        .catch((e) => {
          console.warn("汇率来源失败", e && e.message);
          if (--pending === 0) fallback();
        });
    }
  });
}

module.exports = { fetchLatestRates, FALLBACK };
