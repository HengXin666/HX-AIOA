// 主页 (README) 顶部 (#2220): 能力图标网格与贡献者头像, 图标 / 品牌 / 颜色与官网同源 (icons.gen.mjs, tokens.gen.css); 先跑 gen-content
// 用法: node site/scripts/readme-assets.mjs   改写 docs/assets/readme/{capabilities,people}.svg 与 README.md 里 <!-- site:start --> 到 <!-- site:end --> 一段
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ICONS, FN, BRANDS, SOURCE } from "../src/icons.gen.mjs";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = join(SITE, "..");
const ASSETS = join(ROOT, "docs", "assets", "readme");
const SITE_URL = "https://hengxin666.github.io/HX-AIOA/";
const REPO = "https://github.com/HengXin666/HX-AIOA";
const SIZE = 56;

const css = readFileSync(join(SITE, "src", "tokens.gen.css"), "utf8");
const token = (k) => new RegExp(`--${k}: ([^;]+);`).exec(css)[1];
const C = { bg: token("background"), card: token("card"), line: token("border"), fg: token("foreground"), mu: token("muted-foreground"), raised: token("muted") };
const FONT = `-apple-system, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', sans-serif`;
const content = JSON.parse(readFileSync(join(SITE, ".gen", "content.json"), "utf8"));

const iconAt = (name, x, y, s) => {
  const node = ICONS[name];
  if (!node) throw new Error(`icons.gen.mjs 里没有图标 ${name}`);
  const body = node.map(([t, a]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
  return `<g transform="translate(${x} ${y}) scale(${s / 24})" fill="none" stroke="${C.fg}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
};

const CAPS = [
  [FN.group, "群与单聊"], [FN.forward, "合并转发"], [FN.favorite, "收藏"], [FN.pick, "精选"], [FN.topic, "议题"], [FN.todo, "待办"],
  [FN.overview, "日常看板"], [FN.serverBoard, "服务器看板"], [FN.resources, "资源"], [FN.github, "GitHub"], [FN.workspace, "hxoa 工作区"], ["hard-drive", "网盘"],
  [FN.agent, "三种 Agent"], ["code-xml", "Agent GUI"], ["terminal", "hxaioa 命令行"], ["send", "消息推送"], ["puzzle", "插件"], ["command", "全局搜索 ⌘K"],
];

function capabilities() {
  const cols = 6;
  const cw = 200;
  const ch = 104;
  const W = cols * cw + 40;
  const H = Math.ceil(CAPS.length / cols) * ch + 40;
  const cells = CAPS.map(([icon, label], i) => {
    const x = 20 + (i % cols) * cw;
    const y = 20 + Math.floor(i / cols) * ch;
    return `<rect x="${x + 6}" y="${y + 6}" width="${cw - 12}" height="${ch - 12}" rx="14" fill="${C.card}" stroke="${C.line}"/>${iconAt(icon, x + cw / 2 - 14, y + 22, 28)}<text x="${x + cw / 2}" y="${y + 80}" text-anchor="middle" fill="${C.mu}" font-size="15" font-family="${FONT}">${label}</text>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><!-- 由 site/scripts/readme-assets.mjs 生成; 图标与 App 同源 (lucide-react ${SOURCE.lucide}, 协议 FN_ICON / CUSTOM_GLYPHS) --><rect width="${W}" height="${H}" rx="20" fill="${C.bg}"/>${cells}</svg>\n`;
}

async function dataUrl(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`取头像失败 ${r.status}: ${url}`);
  return `data:${r.headers.get("content-type") || "image/png"};base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`;
}

// 贡献者一行: 人 = GitHub 头像 (生成时取一次嵌进来), Agent = App 同款品牌头像; 圆形, 名字在下
async function people(list) {
  const cw = 104;
  const W = list.length * cw + 24;
  const H = 120;
  const cells = await Promise.all(list.map(async (p, i) => {
    const cx = 12 + i * cw + cw / 2;
    const r = SIZE / 2;
    let face;
    if (p.kind === "agent") {
      const b = BRANDS[p.brand];
      const s = SIZE * 0.56;
      face = `<circle cx="${cx}" cy="${12 + r}" r="${r}" fill="${b.color ?? "white"}"/><g transform="translate(${cx - s / 2} ${12 + r - s / 2}) scale(${s / 24})"><path d="${b.d}" fill="${b.color ? "white" : "black"}"${b.evenodd ? ' fill-rule="evenodd"' : ""}/></g>`;
    } else {
      face = `<clipPath id="c${i}"><circle cx="${cx}" cy="${12 + r}" r="${r}"/></clipPath><image href="${await dataUrl(`${p.avatar}?s=${SIZE * 2}`)}" x="${cx - r}" y="12" width="${SIZE}" height="${SIZE}" clip-path="url(#c${i})"/>`;
    }
    return `${face}<text x="${cx}" y="${12 + SIZE + 26}" text-anchor="middle" fill="${C.mu}" font-size="13" font-family="${FONT}">${p.name}</text>`;
  }));
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><!-- 由 site/scripts/readme-assets.mjs 生成: 人用 GitHub 头像, Agent 用 brands.ts 品牌头像 --><rect width="${W}" height="${H}" rx="20" fill="${C.bg}"/>${cells.join("")}</svg>\n`;
}

const badge = (label, msg, href) => `<a href="${href}"><img alt="${label}" src="https://img.shields.io/badge/${encodeURIComponent(label)}-${encodeURIComponent(msg.replace(/-/g, "--"))}-25292F?style=flat-square"></a>`;

// 版本号徽章用 shields 动态读 GitHub release, 不会过期
const release = (label, filter, href) => `<a href="${href}"><img alt="${label}" src="https://img.shields.io/github/v/release/HengXin666/HX-AIOA?filter=${encodeURIComponent(filter)}&include_prereleases&label=${encodeURIComponent(label)}&color=25292F&style=flat-square"></a>`;

function block(c) {
  const names = c.contributors.map((p) => p.name).join(", ");
  return `<!-- site:start (由 site/scripts/readme-assets.mjs 生成, 别手改) -->
<p>
  <a href="${SITE_URL}"><b>官网</b></a> · <a href="${SITE_URL}features/">能力</a> · <a href="${SITE_URL}plugins/">插件市场</a> · <a href="${SITE_URL}download/">下载</a> · <a href="${SITE_URL}changelog/">更新日志</a>
</p>
<p>
  ${badge("官网", "hengxin666.github.io", SITE_URL)}
  ${release("安卓", "android-*", `${REPO}/releases/latest`)}
  ${release("命令行", "cli-v*", `${REPO}/releases?q=cli-v`)}
  ${badge("插件", `${c.plugins.length} 个`, `${SITE_URL}plugins/`)}
  <a href="${REPO}/actions/workflows/site.yml"><img alt="官网构建" src="${REPO}/actions/workflows/site.yml/badge.svg"></a>
</p>
<p><a href="${SITE_URL}features/"><img src="docs/assets/readme/capabilities.svg" width="100%" alt="能力: 群与单聊, 合并转发, 收藏, 精选, 议题, 待办, 日常看板, 服务器看板, 资源, GitHub, hxoa 工作区, 网盘, 三种 Agent, Agent GUI, hxaioa 命令行, 消息推送, 插件, 全局搜索"></a></p>
<p><a href="${SITE_URL}community/#wall"><img src="docs/assets/readme/people.svg" alt="贡献者: ${names}"></a></p>
<!-- site:end -->`;
}

writeFileSync(join(ASSETS, "capabilities.svg"), capabilities());
writeFileSync(join(ASSETS, "people.svg"), await people(content.contributors.slice(0, 12)));
const readmePath = join(ROOT, "README.md");
const readme = readFileSync(readmePath, "utf8");
const re = /<!-- site:start[\s\S]*?<!-- site:end -->/;
if (!re.test(readme)) throw new Error("README.md 里没有 <!-- site:start --> ... <!-- site:end --> 段");
writeFileSync(readmePath, readme.replace(re, block(content)));
console.log(`readme-assets: 能力 ${CAPS.length} 项, 贡献者 ${Math.min(12, content.contributors.length)} 位`);
