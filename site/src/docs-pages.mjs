// 文档站 (#2266): 首页 (大搜索框, 常搜, 3 步上手, 分类), 文档页三栏 (目录树 / 正文 / 本页目录), ⌘K 命令面板
import { ic, esc, kbd, blob, ISSUE_NEW, EXT } from "./layout.mjs";

const QUICK = [["deploy/docker", "部署服务端", "Docker 自托管或 Cloudflare, 填好密钥起起来"], ["deploy/cloudflare", "接上 Cloudflare", "合入自动部署, 密钥与 CI 一次配好"], ["agent-guide", "接入第一个 Agent", "在群里 @ 它派活, 三种 Agent 怎么选"]];
const POPULAR = ["Docker", "外接令牌", "推送", "插件", "终端", "额度"];
const GROUP_TOP = 5;

const byslug = (d) => new Map(d.docs.map((x) => [x.slug, x]));
const subnav = (base, d, cur) => `<div class="dsub"><div class="wrap"><nav class="dsub-l" aria-label="文档分类">${[`<a href="${base}docs/"${cur === "" ? ' class="on"' : ""}>总览</a>`, ...d.groups.map((g) => `<a href="${base}docs/${g.docs[0]}/"${cur === g.id ? ' class="on"' : ""}>${g.title}</a>`)].join("")}</nav><button type="button" class="dsub-s" data-palette-open>${ic("search")}<span>搜文档</span>${kbd("⌘K")}</button></div></div>`;

export function docsHome(base, d) {
  const m = byslug(d);
  const quick = QUICK.filter(([s]) => m.has(s)).map(([s, t, l], i) => `<a class="card qs" href="${base}docs/${s}/"><span class="qs-n mono">${i + 1}</span><span class="qs-b"><b>${t}</b><span class="muted sm">${l}</span></span><span class="muted sm mono">${m.get(s).mins} 分钟</span></a>`).join("");
  const cats = d.groups.map((g) => `<div class="card dcat reveal"><div class="dcat-h">${ic(g.icon)}<b>${g.title}</b></div><p class="muted sm">${g.line}</p><ul>${g.docs.slice(0, GROUP_TOP).map((s) => `<li><a href="${base}docs/${s}/">${esc(m.get(s).title)}</a></li>`).join("")}</ul>${g.docs.length > GROUP_TOP ? `<a class="more sm" href="${base}docs/${g.docs[0]}/">全部 ${g.docs.length} 篇${ic("arrow-right", "i")}</a>` : ""}</div>`).join("");
  return `${subnav(base, d, "")}
<div class="dh"><div class="wrap">
  <h1>文档</h1>
  <p class="lead">部署, 接入 Agent, 写插件, 每个功能怎么用; 都取自仓库 docs/ 目录, 随 main 更新。</p>
  <button type="button" class="dh-search" data-palette-open>${ic("search")}<span>搜文档, 比如 "外接令牌"</span>${kbd("⌘K")}</button>
  <div class="dh-pop"><span class="muted sm">常搜:</span>${POPULAR.map((p) => `<button type="button" class="chip outline" data-palette-open data-q="${p}">${p}</button>`).join("")}</div>
</div></div>
<div class="wrap">
  <div class="qsg reveal">${quick}</div>
  <div class="grid g3 dcats joined">${cats}</div>
  <div class="card dhelp reveal"><div><b>哪里没写清楚, 或者步骤过时了?</b><span class="muted sm">在 GitHub 提个 issue, 文档和代码一起修。</span></div><div class="dhelp-a"><a class="btn outline sm" href="${ISSUE_NEW}"${EXT}>${ic("github")}<span>提交 issue</span></a><a class="btn ghost sm" href="${base}community/"><span>去社区</span></a></div></div>
</div>`;
}

export function docPage(base, d, doc) {
  const m = byslug(d);
  const flat = d.groups.flatMap((g) => g.docs);
  const i = flat.indexOf(doc.slug);
  const prev = m.get(flat[i - 1]);
  const next = m.get(flat[i + 1]);
  const group = d.groups.find((g) => g.id === doc.group);
  const tree = d.groups.map((g) => `<details class="tree-g"${g.id === doc.group ? " open" : ""}><summary>${ic(g.icon)}<span>${g.title}</span><span class="muted mono">${g.docs.length}</span>${ic("chevron-down", "i car")}</summary><ul>${g.docs.map((s) => `<li><a href="${base}docs/${s}/"${s === doc.slug ? ' class="on" aria-current="page"' : ""}>${esc(m.get(s).title)}</a></li>`).join("")}</ul></details>`).join("");
  const toc = doc.headings.length ? `<div class="toc-h">本页内容</div><ul class="toc-l" data-toc>${doc.headings.map((h) => `<li class="d${h.depth}"><a href="#${h.id}" data-toc-link="${h.id}">${esc(h.text)}</a></li>`).join("")}</ul>` : "";
  return `${subnav(base, d, doc.group)}
<div class="wrap doc">
  <aside class="tree" aria-label="文档目录"><button type="button" class="tree-t" data-tree-toggle aria-expanded="false">${ic("menu")}<span>目录</span></button><div class="tree-b" data-tree>${tree}</div></aside>
  <article class="doc-main">
    <nav class="crumb" aria-label="路径"><a href="${base}docs/">文档</a>${ic("chevron-right", "i")}<span>${group.title}</span></nav>
    <h1>${esc(doc.title)}</h1>
    ${doc.desc ? `<p class="doc-desc">${esc(doc.desc)}</p>` : ""}
    <div class="doc-meta muted sm"><span>${ic("clock", "i")}约 ${doc.mins} 分钟</span>${doc.updated ? `<span>更新于 <span class="mono">${doc.updated}</span></span>` : ""}<a class="u" href="${blob(doc.src)}"${EXT}>${ic("github", "i")}在 GitHub 上看</a></div>
    <div class="prose" data-prose>${doc.html}</div>
    <nav class="pn">${prev ? `<a class="card" href="${base}docs/${prev.slug}/"><span class="muted sm">上一篇</span><b>${esc(prev.title)}</b></a>` : "<span></span>"}${next ? `<a class="card r" href="${base}docs/${next.slug}/"><span class="muted sm">下一篇</span><b>${esc(next.title)}</b></a>` : ""}</nav>
  </article>
  <aside class="toc">${toc}<div class="toc-x"><a href="${blob(doc.src)}"${EXT}>${ic("pencil")}编辑这一页</a><a href="${ISSUE_NEW}"${EXT}>${ic("message-circle")}反馈文档问题</a><a href="#main" data-totop-link>${ic("arrow-up")}回到顶部</a></div></aside>
</div>`;
}

// ⌘K 面板: 页面直达 + 文档标题 / 章节 / 正文, 索引在第一次打开时加载
export function palette(base) {
  const pages = [["", "首页", ic("house")], ["features/", "能力", ic("sparkles")], ["plugins/", "插件市场", ic("puzzle")], ["docs/", "文档", ic("book-open")], ["changelog/", "更新日志", ic("history")], ["community/", "社区", ic("users")], ["contributors/", "贡献者", ic("heart")], ["download/", "下载", ic("download")]];
  return `<div class="pal" data-palette hidden role="dialog" aria-modal="true" aria-label="搜索">
  <div class="pal-bg" data-palette-close></div>
  <div class="pal-box">
    <div class="pal-in">${ic("search")}<input type="text" placeholder="搜页面与文档的标题, 章节和正文" aria-label="搜索" data-palette-input autocomplete="off" spellcheck="false">${kbd("Esc")}</div>
    <div class="pal-r" data-palette-results role="listbox" aria-label="结果">${pages.map(([u, t, i]) => `<a class="pal-i" role="option" href="${base}${u}" data-page>${i}<span class="pal-t">${t}</span><span class="pal-g">页面</span></a>`).join("")}</div>
    <template data-ic-doc>${ic("file-text")}</template><template data-ic-h>${ic("hash")}</template>
    <div class="pal-f muted"><span>${kbd("↑")}${kbd("↓")}选择</span><span>${kbd("Enter")}打开</span><span>${kbd("Esc")}关闭</span></div>
  </div>
</div>`;
}
