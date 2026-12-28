// 生成「羊毛日报」Markdown。只在有新羊毛时才输出内容，没有则输出空文件（静默，不打扰）。
// 运行：node scripts/digest.mjs

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const ITEMS_FILE = path.join(ROOT, "data", "items.json");
const OUT_FILE = path.join(ROOT, "digest.md");

const DEAL_TAGS = ["免费额度", "优惠折扣"];
const WINDOW_HOURS = 36;

function beijingTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
}

const data = JSON.parse(fs.readFileSync(ITEMS_FILE, "utf8"));
const items = data.items || [];
const cutoff = Date.now() - WINDOW_HOURS * 3600 * 1000;

const deals = items.filter((item) => {
  const tags = item.tags || [];
  if (!tags.some((t) => DEAL_TAGS.includes(t))) return false;
  const seen = Date.parse(item.firstSeen || item.publishedAt);
  return !Number.isNaN(seen) && seen >= cutoff;
});

const freeModel = items.find((item) => item.sourceId === "openrouter-free");
const changedSources = (data.sources || []).filter((s) => s.status === "changed");

if (!deals.length && !changedSources.length) {
  fs.writeFileSync(OUT_FILE, "");
  console.log("没有新羊毛，本次不推送。");
  process.exit(0);
}

const lines = [];
lines.push(`> 抓取时间：${beijingTime(data.generated_at || new Date().toISOString())}（北京时间）`);
lines.push("");

if (deals.length) {
  lines.push(`## 新羊毛 ${deals.length} 条`);
  lines.push("");
  for (const item of deals) {
    lines.push(`### ${item.title}`);
    lines.push("");
    if (item.summary) lines.push(item.summary);
    lines.push("");
    lines.push(`- 来源：${item.sourceName} · ${beijingTime(item.publishedAt)}`);
    lines.push(`- 原文：${item.link}`);
    lines.push("");
  }
}

if (changedSources.length) {
  lines.push("## 官方页面有变动");
  lines.push("");
  for (const source of changedSources) {
    lines.push(`- **${source.name}**：${source.note || "内容已更新"}`);
  }
  lines.push("");
}

if (freeModel && !deals.includes(freeModel)) {
  lines.push("## 免费模型现状");
  lines.push("");
  lines.push(freeModel.summary);
  lines.push("");
  lines.push(`- 列表：${freeModel.link}`);
  lines.push("");
}

lines.push("---");
lines.push("");
lines.push("额度、地区限制与有效期以官方页面为准。站点每日北京时间 09:30 自动更新。");

fs.writeFileSync(OUT_FILE, lines.join("\n"));
console.log(`已生成 digest.md：${deals.length} 条新羊毛，${changedSources.length} 个页面变动。`);
