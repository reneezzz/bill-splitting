# bill-splitting

活动分账微信小程序：多人记账、费用分摊与手动结算。

现在是网页原型：和朋友一起记账，最后自动算出谁该转给谁多少钱。以后会做成微信小程序。

- 网页：https://reneezzz.github.io/bill-splitting/
- 演示模式（不存数据，随便点）：https://reneezzz.github.io/bill-splitting/?demo

## 功能

- 新建账单，把链接发给朋友，有链接的人都能一起记账
- 手填名字添加成员
- 每笔账写清楚花在哪、多少钱、谁付的、哪些人分
- 自动算出转账方案（谁转给谁多少），转账笔数尽量少
- 账目可以编辑、删除，别人改了会自动刷新

## 文件

| 文件 | 作用 | 做小程序时 |
|---|---|---|
| `split.js` | 分账计算逻辑（纯函数） | 原样复制过去 |
| `db.js` | 读写数据（Supabase） | 换成微信云数据库 |
| `index.html`、`style.css`、`app.js` | 界面 | 按 Figma 重写成 WXML/WXSS |
| `schema.sql` | 数据库建表 | 参考同样的结构 |
| `config.js` | Supabase 地址和公开 key | 不需要 |

## 第一次使用前

在 Supabase 后台 → SQL Editor 里运行一次 `schema.sql`。

## 测试计算逻辑

```
npm test
```

## 注意

原型阶段没有登录，任何拿到账单链接的人都能修改和删除，不要放敏感信息。
