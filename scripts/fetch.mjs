// 抓取官方 RSS / 监测官方页面变更 / 读取官方接口，生成 data/items.js 供页面加载。
// 运行：node scripts/fetch.mjs（Node 18+，零第三方依赖）

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(import.meta.dirname, "..");
const SOURCES = path.join(ROOT, "data", "sources.json");
const ITEMS = path.join(ROOT, "data", "items.json");
const SNAPSHOTS = path.join(ROOT, "data", "snapshots.json");
const ITEMS_JS = path.join(ROOT, "data", "items.js");

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const MAX_ITEMS = 400;
const SNAPSHOT_LINES = 600;

const nowISO = () => new Date().toISOString();

function decodeEntities(text = "") {
  return text
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}

// RSS 的 description 常被转义两层：解码 → 剥标签 → 再解码剥一次
function stripTags(html = "") {
  const once = (input) =>
    decodeEntities(input)
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]*>/g, " ");
  return once(once(html)).replace(/\s+/g, " ").trim();
}

function pick(block, tags) {
  for (const tag of tags) {
    const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
    if (m) return m[1];
  }
  return "";
}

function pickLink(block) {
  const attr = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (attr) return attr[1];
  const inner = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
  if (inner && /^https?:/i.test(stripTags(inner[1]))) return stripTags(inner[1]);
  const guid = block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i);
  if (guid && /^https?:/i.test(stripTags(guid[1]))) return stripTags(guid[1]);
  return "";
}

async function fetchText(url, attempt = 1) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"
      },
      redirect: "follow",
      signal: controller.signal
    });
    // 官方站点偶发 429/5xx，退避重试两次
    if (!res.ok) {
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await new Promise((r) => setTimeout(r, attempt * 1500));
        return fetchText(url, attempt + 1);
      }
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.text();
  } catch (error) {
    if (attempt < 3 && error.name !== "AbortError") {
      await new Promise((r) => setTimeout(r, attempt * 1500));
      return fetchText(url, attempt + 1);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function parseFeed(xml) {
  const isAtom = /<entry[\s>]/i.test(xml);
  const blocks = isAtom
    ? xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || []
    : xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];

  return blocks
    .map((block) => {
      const rawDate = stripTags(pick(block, isAtom ? ["published", "updated"] : ["pubDate", "pubdate"]));
      const summary = stripTags(pick(block, ["description", "summary", "content:encoded", "content"]))
        .replace(/https?:\/\/\S+/g, "")
        .replace(/(?:[\w.-]+\/){2,}[\w.-]*/g, " ")
        .replace(/\s{2,}/g, " ")
        .trim()
        .slice(0, 200);
      const time = Date.parse(rawDate);
      return {
        title: stripTags(pick(block, ["title"])),
        link: pickLink(block),
        summary,
        publishedAt: Number.isNaN(time) ? nowISO() : new Date(time).toISOString()
      };
    })
    .filter((item) => item.title && item.link && /^https?:/i.test(item.link));
}

const TAG_RULES = [
  { tag: "免费额度", re: /free tier|free plan|free credits?|free trial|no cost|免费|额度|试用|赠送/i },
  { tag: "优惠折扣", re: /discount|promo|coupon|%\s*off|优惠|折扣|促销|降价|price cut|cheaper/i },
  { tag: "新模型", re: /launch|release|introduc|announc|发布|上线|推出|new model|preview/i },
  { tag: "Agent 工具", re: /agent|mcp|tool use|workflow|copilot|assistant/i },
  { tag: "本地部署", re: /ollama|local|on-device|本地|量化|gguf|llama\.cpp/i },
  { tag: "开源", re: /open[-\s]?source|github|apache|mit license|开源/i }
];

const classify = (text) => TAG_RULES.filter((r) => r.re.test(text)).map((r) => r.tag);

function pageToLines(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|li|div|h[1-6]|tr|section|article)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length >= 8 && l.length <= 220)
    .filter((l) => !/^(登录|注册|首页|上一页|下一页|返回顶部|cookie)/i.test(l));
}

const hashLines = (lines) =>
  crypto.createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 16);

async function fetchOpenRouterFree() {
  const res = await fetch("https://openrouter.ai/api/v1/models", {
    headers: { "User-Agent": UA, Accept: "application/json" }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return (json.data || [])
    .filter((m) => {
      const p = m.pricing || {};
      return /:free$/.test(m.id || "") || (String(p.prompt) === "0" && String(p.completion) === "0");
    })
    .map((m) => ({ id: m.id, name: m.name || m.id, context: m.context_length || 0 }))
    .sort((a, b) => b.context - a.context);
}

async function main() {
  const config = JSON.parse(fs.readFileSync(SOURCES, "utf8"));
  const previous = fs.existsSync(ITEMS) ? JSON.parse(fs.readFileSync(ITEMS, "utf8")).items || [] : [];
  const snapshots = fs.existsSync(SNAPSHOTS) ? JSON.parse(fs.readFileSync(SNAPSHOTS, "utf8")) : {};

  const status = [];
  const fetched = [];

  for (const feed of (config.feeds || []).filter((f) => f.enabled)) {
    try {
      let items = parseFeed(await fetchText(feed.url));
      if (feed.match) {
        const re = new RegExp(feed.match, "i");
        items = items.filter((i) => re.test(feed.titleOnly ? i.title : `${i.title} ${i.summary}`));
      }
      items = items
        .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
        .slice(0, feed.maxItems || 10)
        .map((i) => ({
          ...i,
          sourceId: feed.id,
          sourceName: feed.name,
          group: feed.group,
          kind: "feed",
          tags: classify(`${i.title} ${i.summary}`)
        }));
      fetched.push(...items);
      status.push({ id: feed.id, name: feed.name, type: "feed", status: "ok", count: items.length });
      console.log(`[feed] ${feed.name} → ${items.length} 条`);
    } catch (error) {
      status.push({
        id: feed.id, name: feed.name, type: "feed", status: "fail", count: 0,
        error: String(error.message || error)
      });
      console.log(`[feed] ${feed.name} ✗ ${error.message || error}`);
    }
  }

  for (const watch of (config.watches || []).filter((w) => w.enabled)) {
    try {
      const lines = pageToLines(await fetchText(watch.url)).slice(0, SNAPSHOT_LINES);
      const hash = hashLines(lines);
      const prev = snapshots[watch.id];

      if (!prev) {
        snapshots[watch.id] = { hash, lines, checkedAt: nowISO() };
        status.push({ id: watch.id, name: watch.name, type: "watch", status: "ok", count: 0, note: "首次建立基线" });
        console.log(`[watch] ${watch.name} → 建立基线 ${lines.length} 行`);
        continue;
      }

      if (prev.hash === hash) {
        snapshots[watch.id] = { ...prev, checkedAt: nowISO() };
        status.push({ id: watch.id, name: watch.name, type: "watch", status: "ok", count: 0 });
        console.log(`[watch] ${watch.name} → 无变化`);
        continue;
      }

      const prevSet = new Set(prev.lines || []);
      const added = lines.filter((l) => !prevSet.has(l)).slice(0, 12);
      snapshots[watch.id] = { hash, lines, checkedAt: nowISO() };
      const summary = added.length
        ? added.join(" / ").slice(0, 240)
        : "页面内容有调整，但未识别出新增文字片段，请打开原页面确认。";

      fetched.push({
        title: `${watch.name} 页面有更新`,
        link: watch.url,
        summary,
        publishedAt: nowISO(),
        sourceId: watch.id,
        sourceName: watch.name,
        group: watch.group,
        kind: "watch",
        tags: classify(`${watch.name} ${summary}`)
      });
      status.push({
        id: watch.id, name: watch.name, type: "watch", status: "changed", count: 1,
        note: `新增 ${added.length} 个文字片段`
      });
      console.log(`[watch] ${watch.name} → 有更新，新增 ${added.length} 段`);
    } catch (error) {
      status.push({
        id: watch.id, name: watch.name, type: "watch", status: "fail", count: 0,
        error: String(error.message || error)
      });
      console.log(`[watch] ${watch.name} ✗ ${error.message || error}`);
    }
  }

  for (const special of (config.specials || []).filter((s) => s.enabled)) {
    try {
      const free = await fetchOpenRouterFree();
      const prev = snapshots[special.id] || {};
      const prevIds = prev.ids || [];
      const ids = free.map((m) => m.id);
      const addedIds = prevIds.length ? ids.filter((id) => !prevIds.includes(id)) : [];
      const removedIds = prevIds.length ? prevIds.filter((id) => !ids.includes(id)) : [];
      snapshots[special.id] = { ids, checkedAt: nowISO() };

      const top = free.slice(0, 6).map((m) => m.name).join("、");
      let summary = addedIds.length
        ? `新增 ${addedIds.length} 个：${addedIds.slice(0, 6).join("、")}。当前共 ${ids.length} 个免费模型，例如 ${top}。`
        : `当前共 ${ids.length} 个免费模型，例如 ${top}。`;
      if (removedIds.length) summary += ` 另有 ${removedIds.length} 个已下架免费档。`;

      fetched.push({
        title: `OpenRouter 免费模型：当前 ${ids.length} 个可用`,
        link: "https://openrouter.ai/models?max_price=0",
        summary,
        publishedAt: nowISO(),
        sourceId: special.id,
        sourceName: special.name,
        group: special.group,
        kind: "list",
        tags: ["免费额度"].concat(addedIds.length ? ["优惠折扣"] : [])
      });
      status.push({
        id: special.id, name: special.name, type: "api",
        status: addedIds.length ? "changed" : "ok", count: 1,
        note: addedIds.length ? `新增 ${addedIds.length} 个免费模型` : `${ids.length} 个免费模型`
      });
      console.log(`[api] ${special.name} → ${ids.length} 个免费模型，新增 ${addedIds.length}`);
    } catch (error) {
      status.push({
        id: special.id, name: special.name, type: "api", status: "fail", count: 0,
        error: String(error.message || error)
      });
      console.log(`[api] ${special.name} ✗ ${error.message || error}`);
    }
  }

  const byKey = new Map();
  for (const item of previous) byKey.set(`${item.sourceId}|${item.link}`, item);
  for (const item of fetched) {
    const key = `${item.sourceId}|${item.link}`;
    const old = byKey.get(key);
    byKey.set(key, old ? { ...item, firstSeen: old.firstSeen } : { ...item, firstSeen: nowISO() });
  }

  const items = [...byKey.values()]
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
    .slice(0, MAX_ITEMS);

  const payload = { generated_at: nowISO(), sources: status, items };

  fs.mkdirSync(path.dirname(ITEMS), { recursive: true });
  fs.writeFileSync(ITEMS, JSON.stringify({ generated_at: payload.generated_at, items }, null, 2));
  fs.writeFileSync(SNAPSHOTS, JSON.stringify(snapshots, null, 2));
  fs.writeFileSync(ITEMS_JS, `window.__WH_DATA__ = ${JSON.stringify(payload)};\n`);

  const ok = status.filter((s) => s.status !== "fail").length;
  console.log(`\n完成：${ok}/${status.length} 个源可用，共 ${items.length} 条数据`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
