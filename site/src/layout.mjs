// 页面外壳与小件: 导航, 页脚, 图标, 头像, HX-UI 变体件; 图标与品牌路径只取 icons.gen.mjs (与 App 同源), 公开页不用吉祥物
import { ICONS, FN, BRANDS, VARIANTS } from "./icons.gen.mjs";

export const REPO = "https://github.com/HengXin666/HX-AIOA";
export const ISSUE_NEW = `${REPO}/issues/new/choose`;
export const blob = (p) => `${REPO}/blob/main/${p}`;
export const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const EXT = ' target="_blank" rel="noopener"';

const attrs = (o) => Object.entries(o).map(([k, v]) => `${k}="${v}"`).join(" ");
export function ic(name, cls = "i") {
  const node = ICONS[name];
  if (!node) throw new Error(`icons.gen.mjs 里没有图标 ${name}, 先跑 node site/scripts/sync-hxui.mjs`);
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${node.map(([t, a]) => `<${t} ${attrs(a)}/>`).join("")}</svg>`;
}
export const fn = (key, cls) => ic(FN[key], cls);

// 圆形品牌头像, 同 App KitAvatar 的 BrandFace: 有品牌色铺品牌色 + 白字形, 没有的铺白 + 黑字形, 字形占 0.56
export function brandFace(key, size = 40, cls = "av") {
  const b = BRANDS[key];
  if (!b) throw new Error(`brands.ts 里没有品牌 ${key}`);
  const bg = b.color ? `;background:${b.color}` : "";
  const g = Math.round(size * 0.56);
  return `<span class="${cls} bf${b.color ? " c" : ""}" style="width:${size}px;height:${size}px${bg}" title="${esc(b.title)}"><svg viewBox="0 0 24 24" width="${g}" height="${g}" fill="currentColor" aria-hidden="true"><path d="${b.d}"${b.evenodd ? ' fill-rule="evenodd"' : ""}/></svg></span>`;
}

// 头像: 人 = GitHub 头像, Agent = 品牌头像; 一律圆形, 不画首字母
export function avatar(p, size = 40) {
  if (p.kind === "agent") return brandFace(p.brand, size);
  return `<img class="av" src="${p.avatar}?s=${size * 2}" alt="${esc(p.name)}" width="${size}" height="${size}" loading="lazy">`;
}
export const personHref = (p) => (p.kind === "agent" ? `${REPO}/commits/main` : p.login ? `https://github.com/${p.login}` : `${REPO}/graphs/contributors`);

const pick = (kind, v) => {
  if (!VARIANTS[kind].includes(v)) throw new Error(`HX-UI ${kind} 没有变体 ${v}`);
  return v;
};
export function btn(variant, href, text, { ext = false, lg = false, sm = false, icon = "", after = "", attr = "" } = {}) {
  const size = lg ? " lg" : sm ? " sm" : "";
  return `<a class="btn ${pick("button", variant)}${size}" href="${href}"${ext ? EXT : ""}${attr ? ` ${attr}` : ""}>${icon}<span>${text}</span>${after}</a>`;
}
export const badge = (variant, text, cls = "") => `<span class="badge ${pick("badge", variant)}${cls ? ` ${cls}` : ""}">${text}</span>`;
export const chip = (variant, attr, inner) => `<button type="button" class="chip ${pick("chip", variant)}" ${attr}>${inner}</button>`;
export const kbd = (k) => `<kbd>${k}</kbd>`;
export const fmtNum = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
export const fmtSize = (b) => (b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
export const zhDate = (d) => (d ? `${Number(d.slice(0, 4))}年${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日` : "");

export function copyCmd(cmd, label = "复制", cls = "") {
  return `<div class="cmd mono${cls ? ` ${cls}` : ""}"><span class="p">$</span><code>${esc(cmd)}</code><button type="button" class="copy" data-copy="${esc(cmd)}" aria-label="复制命令">${ic("copy", "i c0")}${ic("check", "i c1")}<span>${label}</span></button></div>`;
}

// 小标题 + 标题 + 说明, 各段共用
export const head = (eyebrow, title, lead = "", more = "") =>
  `<div class="sec-h reveal">${eyebrow ? `<div class="eyebrow">${eyebrow}</div>` : ""}<h2>${title}</h2>${lead ? `<p class="lead">${lead}</p>` : ""}${more}</div>`;

const mi = (href, icon, title, desc, ext = false) =>
  `<a class="mi" role="menuitem" href="${href}"${ext ? EXT : ""}><span class="tile">${icon}</span><span><b>${title}</b><span>${desc}</span></span>${ext ? ic("arrow-up-right", "i ext") : ""}</a>`;

export function nav(base, cur, c) {
  const on = (k) => (cur === k ? ' class="on" aria-current="page"' : "");
  const stars = c.repo.stars == null ? "" : `<span class="stars mono">${fmtNum(c.repo.stars)}</span>`;
  return `<header class="nav" id="nav"><div class="wrap">
  <a class="brandlink" href="${base}" aria-label="HX-AIOA 首页"><span class="logo">HX</span>HX-AIOA</a>
  <nav class="links" id="links" aria-label="主导航">
    <a href="${base}features/"${on("features")}>能力</a>
    <a href="${base}plugins/"${on("plugins")}>插件市场</a>
    <a href="${base}docs/"${on("docs")}>文档</a>
    <a href="${base}changelog/"${on("changelog")}>更新日志</a>
    <div class="dd${cur === "community" ? " on" : ""}"><button type="button" aria-expanded="false" aria-haspopup="true" aria-controls="dd-community">社区${ic("chevron-down", "i caret")}</button><div class="menu" id="dd-community" role="menu">
      ${mi(`${base}community/`, ic("users"), "社区汇总", "反馈渠道, 参与方式与贡献者")}
      ${mi(`${base}contributors/`, ic("heart"), "贡献者", "每一位让 HX-AIOA 变好的人和 Agent")}
      ${mi(`${base}community/#authors`, ic("puzzle"), "插件作者", "写插件, 上架官方源或挂自己的源")}
      <hr>
      ${mi(ISSUE_NEW, fn("github"), "报告问题", "在 GitHub 上开 issue", true)}
      ${mi(blob("AGENTS.md"), ic("book-open"), "开发规范", "仓库全部由 Agent 按它开发", true)}
    </div></div>
    <a href="${base}download/"${on("download")}>下载</a>
    <a class="m-only" href="${REPO}"${EXT}>GitHub</a>
  </nav>
  <div class="right">
    <a class="btn ghost gh" href="${REPO}"${EXT} aria-label="GitHub 仓库">${fn("github")}${stars}</a>
    <button type="button" class="btn ghost kbtn" data-palette-open aria-label="搜索文档">${ic("search")}<kbd>⌘K</kbd></button>
    ${btn("default", `${base}download/`, "下载", { sm: true })}
    <button class="burger" type="button" aria-label="打开菜单" aria-expanded="false" aria-controls="links" data-burger>${ic("menu", "i b0")}${ic("x", "i b1")}</button>
  </div>
</div></header>`;
}

export function footer(base, c) {
  const year = String(c.builtAt).slice(0, 4);
  const v = c.versions;
  const tags = [c.repo.license ? badge("outline", `${c.repo.license} 开源`) : badge("outline", "开源"), v.android ? badge("outline", v.android.tag) : "", v.cli ? badge("outline", v.cli.tag) : ""].join("");
  const col = (t, links) => `<div><h4>${t}</h4>${links.map(([h, x, e]) => `<a href="${h}"${e ? EXT : ""}>${x}${e ? ic("arrow-up-right", "i ext") : ""}</a>`).join("")}</div>`;
  return `<footer><div class="wrap">
  <div class="fcols">
    <div class="fbrand"><a class="brandlink" href="${base}"><span class="logo">HX</span>HX-AIOA</a><p class="muted">一个人的 All In One App: 消息总线 + Agent, 万物皆插件, 一套 Cloudflare 全私有部署。</p><div class="ftags">${tags}</div><div class="fsoc"><a class="btn ghost icon" href="${REPO}"${EXT} aria-label="GitHub">${fn("github")}</a></div></div>
    ${col("产品", [[`${base}download/`, "下载"], [`${base}features/`, "能力"], [`${base}plugins/`, "插件市场"], [`${base}changelog/`, "更新日志"]])}
    ${col("文档", [[`${base}docs/`, "文档总览"], [`${base}docs/deploy/docker/`, "Docker 自托管"], [`${base}docs/agent-guide/`, "Agent 接入"], [`${base}docs/client/cli/`, "hxaioa 命令行"]])}
    ${col("开源与社区", [[`${base}community/`, "社区汇总"], [`${base}contributors/`, "贡献者"], [REPO, "GitHub", true], [ISSUE_NEW, "报告问题", true]])}
    ${col("仓库", [[blob("AGENTS.md"), "开发规范", true], [`${REPO}/releases`, "发布页", true], [`${REPO}/actions/workflows/site.yml`, "官网构建", true]])}
  </div>
  <div class="fbot"><span>© ${year} HX-AIOA · 由 Agent 开发, 开源共建</span><span class="mono">构建于 ${String(c.builtAt).slice(0, 10)} · ${esc(c.commit)}</span></div>
  <div class="fword" aria-hidden="true">HX-AIOA</div>
</div></footer>
<button class="totop" type="button" aria-label="回到顶部" data-totop>${ic("arrow-up")}</button>`;
}

export function page({ base, cur, title, desc, body, c, css, js, palette }) {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta name="color-scheme" content="dark">
${css}
</head><body data-base="${base}">
<a class="skip" href="#main">跳到正文</a>
${nav(base, cur, c)}
<main id="main">${body}</main>
${footer(base, c)}
${palette}
${js}
</body></html>`;
}
