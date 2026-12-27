// 页面外壳: 导航, 页脚, 图标与头像, HX-UI 变体件 (#2220); 图标与品牌路径只取 icons.gen.mjs (与 App 同源), 吉祥物能否公开未定, 公开页不用
import { ICONS, FN, BRANDS, VARIANTS } from "./icons.gen.mjs";
import { SCRIPT } from "./script.mjs";

export const REPO = "https://github.com/HengXin666/HX-AIOA";
export const blob = (p) => `${REPO}/blob/main/${p}`;
export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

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
  return `<span class="${cls} bf${b.color ? " c" : ""}" style="width:${size}px;height:${size}px${bg}" title="${esc(b.title)}"><svg viewBox="0 0 24 24" width="${Math.round(size * 0.56)}" height="${Math.round(size * 0.56)}" fill="currentColor" aria-hidden="true"><path d="${b.d}"${b.evenodd ? ' fill-rule="evenodd"' : ""}/></svg></span>`;
}

// 头像: 人 = GitHub 头像, Agent = 品牌头像; 一律圆形, 不画首字母
export function avatar(p, size = 40) {
  if (p.agent) return brandFace(p.brand, size);
  return `<img class="av" src="${p.avatar}?s=${size * 2}" alt="${esc(p.name)}" width="${size}" height="${size}" loading="lazy">`;
}
export const personHref = (p) => (p.agent ? `${REPO}/commits/main` : `https://github.com/${p.login}`);

// HX-UI components.json 的变体名: 写错在构建时就报
const pick = (kind, v) => {
  if (!VARIANTS[kind].includes(v)) throw new Error(`HX-UI ${kind} 没有变体 ${v}`);
  return v;
};
export function btn(variant, href, text, { ext = false, lg = false, icon = "" } = {}) {
  const t = ext ? ' target="_blank" rel="noopener"' : "";
  return `<a class="btn ${pick("button", variant)}${lg ? " lg" : ""}" href="${href}"${t}>${icon}${text}</a>`;
}
export const badge = (variant, text) => `<span class="badge ${pick("badge", variant)}">${text}</span>`;
export const chip = (variant, attrsStr, inner) => `<button type="button" class="chip ${pick("chip", variant)}" ${attrsStr}>${inner}</button>`;

export function copyCmd(cmd, label = "复制") {
  return `<div class="cmd mono"><span class="p">$</span><code>${esc(cmd)}</code><button type="button" class="copy" data-copy="${esc(cmd)}" aria-label="复制命令">${ic("copy", "i c0")}${ic("check", "i c1")}<span>${label}</span></button></div>`;
}

const mi = (href, icon, title, desc, tag = "") =>
  `<a class="mi" role="menuitem" href="${href}"><span class="tile">${icon}</span><span><b>${title}</b><span>${desc}</span></span>${tag ? badge("outline", tag) : ""}</a>`;

export function nav(base, cur) {
  const on = (k) => (cur === k ? ' class="on" aria-current="page"' : "");
  return `<header class="nav" id="nav"><div class="wrap">
  <a class="brandlink" href="${base}"><span class="logo">HX</span>HX-AIOA</a>
  <nav class="links" id="links" aria-label="主导航">
    <a href="${base}features/"${on("features")}>能力</a>
    <a href="${base}plugins/"${on("plugins")}>插件市场</a>
    <a href="${base}docs/"${on("docs")}>文档</a>
    <a href="${base}changelog/"${on("changelog")}>更新日志</a>
    <div class="dd${cur === "community" ? " on" : ""}"><button type="button" aria-expanded="false" aria-haspopup="true" aria-controls="dd-community">社区${ic("chevron-down", "i caret")}</button><div class="menu" id="dd-community" role="menu">
      ${mi(`${base}community/`, ic("users"), "社区汇总", "GitHub Issues 与应用内的公开群")}
      ${mi(`${base}community/#wall`, ic("heart"), "贡献墙", "每一位让 HX-AIOA 变好的人和 Agent")}
      ${mi(`${base}community/#authors`, ic("puzzle"), "插件作者", "写插件, 上架官方源, 私有源或第三方源")}
      ${mi(`${base}community/#oops`, ic("flame"), "翻车实录", "踩过的坑, 和因此立下的规矩")}
      <hr>
      ${mi(`${base}community/#roadmap`, ic("map"), "路线图", "正在做什么, 下一步做什么")}
      ${mi(`${base}community/#sponsor`, ic("coffee"), "赞助", "请杯咖啡, 帮忙分担一台服务器", "待定")}
    </div></div>
    <a href="${base}download/"${on("download")}>下载</a>
    <a class="m-only" href="${REPO}" target="_blank" rel="noopener">GitHub</a>
    <a class="m-only" href="${base}download/#web">打开 Web</a>
  </nav>
  <div class="right">
    ${btn("outline", REPO, "GitHub", { ext: true, icon: fn("github") })}
    <a class="btn ghost" href="${base}download/#web" title="部署好自己的服务后, 用浏览器打开">打开 Web</a>
    ${btn("default", `${base}download/`, "下载")}
    <button class="burger" type="button" aria-label="打开菜单" aria-expanded="false" aria-controls="links" data-burger>${ic("menu", "i b0")}${ic("x", "i b1")}</button>
  </div>
</div></header>`;
}

export function footer(base, meta) {
  const year = String(meta.builtAt).slice(0, 4);
  return `<footer><div class="wrap">
  <div class="fcols">
    <div><a class="brandlink" href="${base}"><span class="logo">HX</span>HX-AIOA</a><p class="muted fdesc">一个人的 All In One App: 消息总线 + Agent, 万物皆插件, 一套 Cloudflare 全私有部署。</p></div>
    <div><h4>产品</h4><a href="${base}features/">能力</a><a href="${base}plugins/">插件市场</a><a href="${base}changelog/">更新日志</a><a href="${base}download/">下载</a></div>
    <div><h4>文档</h4><a href="${base}docs/#start">快速开始</a><a href="${base}docs/#deploy">自托管部署</a><a href="${base}docs/#plugin">写插件</a><a href="${base}docs/#agent">Agent 接入</a></div>
    <div><h4>社区</h4><a href="${base}community/">社区汇总</a><a href="${base}community/#wall">贡献墙</a><a href="${REPO}/issues" target="_blank" rel="noopener">报告问题</a><a href="${base}community/#roadmap">路线图</a></div>
    <div><h4>仓库</h4><a href="${REPO}" target="_blank" rel="noopener">GitHub</a><a href="${blob("AGENTS.md")}" target="_blank" rel="noopener">开发规范</a><a href="${REPO}/releases" target="_blank" rel="noopener">发布页</a></div>
  </div>
  <div class="fbot"><span>© ${year} HX-AIOA · 由 Agent 开发, 开源共建</span><span class="mono">构建于 ${String(meta.builtAt).slice(0, 10)} · ${meta.commit}</span></div>
</div></footer>
<button class="totop" type="button" aria-label="回到顶部" data-totop>${ic("arrow-up")}</button>`;
}

export function page({ base, cur, title, desc, body, meta, css }) {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${desc}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta name="theme-color" content="#1D2127">
${css}
</head><body>
<a class="skip" href="#main">跳到正文</a>
${nav(base, cur)}
<main id="main">${body}</main>
${footer(base, meta)}
${SCRIPT}
</body></html>`;
}
