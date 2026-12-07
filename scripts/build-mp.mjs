// 把根目录的 split.js（ES module，网页用）转成 CommonJS，
// 复制到小程序前端和云函数里。改了 split.js 之后运行：node scripts/build-mp.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const src = readFileSync(new URL("../split.js", import.meta.url), "utf8");
const names = [...src.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
const body = src.replace(/^export (const|function) /gm, "$1 ");
const out =
  "// 自动生成，不要直接改：源文件是仓库根目录的 split.js，改完运行 node scripts/build-mp.mjs\n" +
  body +
  `\nmodule.exports = { ${names.join(", ")} };\n`;

for (const dir of ["miniprogram/miniprogram/utils", "miniprogram/cloudfunctions/api"]) {
  const target = new URL(`../${dir}/`, import.meta.url);
  mkdirSync(target, { recursive: true });
  writeFileSync(new URL("split.js", target), out);
}
console.log("exported:", names.join(", "));
