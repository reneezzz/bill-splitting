# bill-splitting · 分摊小本

活动分账微信小程序：多人记账、费用分摊与手动结算。

网页原型已经上线；微信小程序的代码在 `miniprogram/` 文件夹里（开发中）。

- 网页：https://reneezzz.github.io/bill-splitting/
- 演示模式（不存数据，随便点）：https://reneezzz.github.io/bill-splitting/?demo

## 功能

- 第一次打开先取名字；新建活动，把链接发给朋友，有链接的人都能一起记账
- 添加成员：分享链接（一键复制），或手动添加名字；朋友打开链接会自动用自己的名字加入
- 记一笔：金额（美元）、花在什么上、谁垫付、谁分摊
- 账目不能编辑：记错了点 × 删掉重新记（有确认弹窗）；别人改了会自动刷新
- 结算后活动封存，结算那一刻锁定汇率；算出谁转给谁多少（转账笔数尽量少），可以标记已付、换成人民币显示
- 首页汇总你在所有活动里还需要付的钱；点底部大加号弹出「新建活动」

## 文件

| 文件 | 作用 | 做小程序时 |
|---|---|---|
| `split.js` | 分账计算逻辑、货币换算（纯函数） | 原样复制过去 |
| `rates.js` | 取最新汇率（取不到时用估计值） | 可复用 |
| `db.js` | 读写数据（Supabase） | 换成微信云数据库 |
| `index.html`、`style.css`、`app.js`、`assets/` | 界面（按 Figma「HTML 版本」）；`assets/logo.png` 是 logo 原图（方案 3） | 按 Figma 重写成 WXML/WXSS |
| `schema.sql` | 数据库建表 | 参考同样的结构 |
| `config.js` | Supabase 地址和公开 key | 不需要 |

## 第一次使用前

在 Supabase 后台 → SQL Editor 里运行一次 `schema.sql`。

## 测试计算逻辑

```
npm test
```

## 微信小程序（`miniprogram/`）

用微信登录，每个人对应自己的账号；用 4 位邀请码或分享卡片加入活动。数据存在微信云开发里，不用 Supabase。

- 记账支持 8 种货币：美元、欧元、英镑、韩元、日元、人民币、新台币、港币
- 首页「你现在还需要付」的货币可以自己选；一个活动里有多种货币时，总支出显示成「$360.00 + ₩42,000」
- 结算时锁定当时的汇率；结算后可以换成任意一种货币显示

| 位置 | 作用 |
|---|---|
| `miniprogram/project.config.json` | 开发者工具的项目设置（AppID 已填好） |
| `miniprogram/miniprogram/` | 小程序页面：起名字、首页、加入活动、活动详情 |
| `miniprogram/cloudfunctions/api/` | 云函数：所有读写都经过它，按微信身份判断能不能改 |
| `miniprogram/tests/` | 本地测试（假数据库 + 假 wx），`cd miniprogram && npm test` |
| `scripts/build-mp.mjs` | 改了根目录的 `split.js` 后运行 `node scripts/build-mp.mjs`，同步到小程序和云函数 |

### 第一次跑起来

1. 下载这个仓库（GitHub 页面 Code → Download ZIP，解压）
2. 打开微信开发者工具 → 导入项目 → 目录选 `miniprogram` 文件夹（不是整个仓库）
3. 点工具栏的「云开发」，开通一个环境（2026-12-31 前开通有 6 个月免费）
4. 在左边文件树右键 `cloudfunctions/api` → 「上传并部署：云端安装依赖」
5. 点「编译」看效果；点「预览」用手机扫码试

## 注意

网页原型没有登录，任何拿到账单链接的人都能修改和删除，不要放敏感信息。
