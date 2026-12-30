# AI 羊毛雷达

`cheadbcei.github.io` 上的静态聚合页：自动抓取 AI 平台官方免费额度、优惠公告、Agent 工具更新，每天北京时间 09:30 更新一次。

不需要服务器、不需要数据库、不需要 API Key。数据由 GitHub Actions 定时抓取，写进 `data/items.js`，页面直接加载。

站点：<https://cheadbcei.github.io>

## 文件结构

```text
.
├── index.html                     # 页面（Bento 布局，读 data/items.js）
├── data
│   ├── sources.json               # 数据源配置，增删源改这里
│   ├── items.json                 # 抓取结果留档
│   ├── items.js                   # 页面实际加载的数据
│   └── snapshots.json             # 页面基线快照
├── scripts
│   ├── fetch.mjs                  # 抓取脚本，Node 18+，零依赖
│   └── digest.mjs                 # 生成羊毛日报，无新增则输出空文件
├── .gitignore
└── .github/workflows
    └── update-deals.yml           # 每天北京时间 09:30 抓取 + 有羊毛就推送
```

## 三类数据怎么来的

| 类型 | 做法 | 覆盖 |
| --- | --- | --- |
| `feeds` | 读官方 RSS / Atom，按关键词过滤 | OpenAI、Google DeepMind、Google 博客、Hugging Face、GitHub、Ollama、Cloudflare、Together AI |
| `watches` | 抓官方页面逐行比对，变了才出条目并摘出新增句子 | 硅基流动定价、阿里云百炼模型页、DeepSeek 定价、火山方舟、Kimi、腾讯混元、Claude 版本说明 |
| `specials` | 调官方公开接口 | OpenRouter `/api/v1/models` 里价格全为 0 的模型，每天对比新增与下架 |

`watches` 只在页面文字真的变化时提醒，不会替你编造"某平台现在送多少额度"这类没核实的结论。

## 每日羊毛推送

`scripts/digest.mjs` 在抓取后运行，**只有出现新的「免费额度 / 优惠折扣 / 官方页面变动」时才推送**，没有新内容就静默，不刷屏。

- 默认通道：仓库里自动开一条 Issue（标题 `羊毛日报 YYYY-MM-DD`），GitHub 会发邮件，手机装 GitHub App 并开启通知即可收到推送
- 可选通道：仓库 `Settings → Secrets and variables → Actions` 加两个 Secret 就同时推到 Telegram
  - `TELEGRAM_BOT_TOKEN`：找 @BotFather 建 bot 拿
  - `TELEGRAM_CHAT_ID`：给 bot 发一句话后查 `https://api.telegram.org/bot<token>/getUpdates` 里的 `chat.id`

## 部署

Pages 的 Source 是 **Deploy from a branch → main / (root)**，任何一次 push（包括工作流自己提交的数据）都会被自动构建发布，不依赖额外的部署工作流。

- 站点地址：<https://cheadbcei.github.io>
- 发布延迟通常 30–90 秒，在仓库 Actions 里看 `pages build and deployment` 这条运行

> 注意：用 `GITHUB_TOKEN` 提交的 push 不会触发其他工作流，所以数据提交靠的是 Pages 的分支自动构建，而不是单独的部署工作流。

## 本地跑

```bash
node scripts/fetch.mjs   # 抓取，生成 data/items.js
node scripts/digest.mjs  # 生成日报，输出到 digest.md
```

抓完直接双击 `index.html` 就能看，不需要起服务器。

## 已知边界

- 官方 RSS 偶尔 429/503，脚本会退避重试两次；仍失败就在页面标「失败」，历史条目不会被删
- 国内平台大多没有 RSS，只能页面比对；站点改版会让某个源失效，改 `sources.json` 里的 URL 即可
- 只抓公开信息，不登录、不绕过任何访问控制
- 额度、地区限制、有效期一律以官方页面为准
- 公开仓库连续 60 天无提交，GitHub 可能自动停用定时工作流，去 Actions 点一下 Enable 即可
- GitHub Pages 属于静态托管，不适合需要登录、支付、服务端逻辑的业务


## 每日巡检简报（data/brief.js）

除了 GitHub Actions 的自动抓取，页面顶部还有一块「每日巡检简报」，内容由豆包工作每天 09:00 的「每日优惠与新项目简报」定时巡检写入。

格式（整文件就是一行赋值）：

```js
window.__WH_BRIEF__ = {
  "date": "2026-12-31",
  "updated_at": "2026-12-31T01:00:00.000Z",
  "summary": "一句话概括当天重点",
  "recommend": { "date": "2026-12-31", "direction": "开源项目部署", "project": "项目名", "url": "https://github.com/..." },
  "html": "<h3>① 云服务器 · VPS · 域名</h3><ul><li>…</li></ul>"
};
```

- `html` 只允许 `<h3> <p> <ul> <li> <strong> <a href>` 这些标签，不能带 `<script>` 或 `on*` 事件；页面加载时会再过滤一次
- `recommend` 记录「当天没有新增时轮换推荐」的兜底项目，下一次巡检读它来保证项目不重复、方向按顺序轮换；非兜底日原样沿用上一条
- 页面没有它时会显示「今日巡检简报生成中」，不会报错
