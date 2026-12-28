// 页面外壳: 导航 (图例 v2), 页脚, 图标. 吉祥物能否公开未定, 下拉图标先用线性图标占位
export const REPO = "https://github.com/HengXin666/HX-AIOA";
const blob = (p) => `${REPO}/blob/main/${p}`;

const P = {
  bus: '<path d="M4 6h16M4 12h16M4 18h10"/><circle cx="19" cy="18" r="2"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 14h.01M15 14h.01"/>',
  plug: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>',
  cloud: '<path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1 0 8z"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 4l-4 16"/>',
  flame: '<path d="M12 22a7 7 0 0 0 7-7c0-4-3-6-4-9-2 2-2 4-3 5-1-1-1-2-1-4-3 2-6 5-6 8a7 7 0 0 0 7 7z"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14"/>',
  coffee: '<path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h2a2 2 0 0 1 0 4h-2M8 2v3M12 2v3"/>',
  book: '<path d="M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-5a3 3 0 0 0-3 3"/>',
  rocket: '<path d="M5 15c-1 1-2 4-2 6 2 0 5-1 6-2M9 15l-3-3c2-6 7-9 13-9 0 6-3 11-9 13z"/><circle cx="15" cy="9" r="1.5"/>',
  term: '<path d="m4 7 5 5-5 5M12 18h8"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
  dl: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
};
export const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[k] ?? P.bolt}</svg>`;
const caret = '<svg class="caret" viewBox="0 0 10 10" fill="currentColor"><path d="M1 3h8L5 8z"/></svg>';

const mi = (href, ic, title, desc, tag = "") =>
  `<a class="mi" href="${href}"><span class="ic">${icon(ic)}</span><span><b>${title}</b><span>${desc}</span></span>${tag ? `<em class="tag">${tag}</em>` : ""}</a>`;

export function nav(base, cur) {
  const on = (k) => (cur === k ? ' class="on"' : "");
  const ddOn = (k) => (cur === k ? " on" : "");
  return `<header class="nav" id="nav"><div class="wrap">
  <a class="brand" href="${base}"><span class="logo">HX</span>HX-AIOA</a>
  <nav class="links">
    <a href="${base}features/"${on("features")}>能力</a>
    <a href="${base}plugins/"${on("plugins")}>插件市场</a>
    <a href="${base}docs/"${on("docs")}>文档</a>
    <a href="${base}changelog/"${on("changelog")}>更新日志</a>
    <div class="dd${ddOn("community")}"><button type="button">社区${caret}</button><div class="menu">
      ${mi(`${base}community/`, "chat", "社区汇总", "QQ 群, GitHub Discussions 和应用内群")}
      ${mi(`${base}community/#wall`, "heart", "贡献墙", "每一位让 HX-AIOA 变好的人和 Agent")}
      ${mi(`${base}community/#authors`, "code", "插件作者", "写插件, 上架官方源, 私有源或第三方源")}
      ${mi(`${base}community/#oops`, "flame", "翻车实录", "踩过的坑, 和因此立下的规矩")}
      <hr>
      ${mi(`${base}community/#roadmap`, "map", "路线图", "正在做什么, 下一步做什么")}
      ${mi(`${base}community/#sponsor`, "coffee", "赞助", "请杯咖啡, 帮忙分担一台服务器", "待定")}
    </div></div>
    <a href="${base}download/"${on("download")}>下载</a>
  </nav>
  <div class="right">
    <a class="ghost" href="#" data-lang title="English 版本筹备中">EN</a>
    <a class="chip" href="${REPO}" target="_blank" rel="noopener">GitHub ★</a>
    <a class="ghost" href="${base}download/#web">登录</a>
    <a class="btn solid" href="${base}download/">下载</a>
    <button class="burger" type="button" aria-label="菜单" data-burger>☰</button>
  </div>
</div></header>`;
}

export function footer(base, meta) {
  return `<footer><div class="wrap">
  <div class="fcols">
    <div><a class="brand" href="${base}"><span class="logo">HX</span>HX-AIOA</a><p class="muted" style="margin:12px 0 0;max-width:280px">一个人的 All In One App: 消息总线 + Agent, 万物皆插件, 一套 Cloudflare 全私有部署。</p></div>
    <div><h4>产品</h4><a href="${base}features/">能力</a><a href="${base}plugins/">插件市场</a><a href="${base}changelog/">更新日志</a><a href="${base}download/">下载</a></div>
    <div><h4>文档</h4><a href="${base}docs/#start">快速开始</a><a href="${base}docs/#deploy">自托管部署</a><a href="${base}docs/#plugin">写插件</a><a href="${base}docs/#agent">Agent 接入</a></div>
    <div><h4>社区</h4><a href="${base}community/">社区汇总</a><a href="${base}community/#wall">贡献墙</a><a href="${REPO}/issues" target="_blank" rel="noopener">报告问题</a><a href="${base}community/#roadmap">路线图</a></div>
    <div><h4>仓库</h4><a href="${REPO}" target="_blank" rel="noopener">GitHub</a><a href="${blob("AGENTS.md")}" target="_blank" rel="noopener">开发规范</a><a href="${REPO}/releases" target="_blank" rel="noopener">发布页</a></div>
  </div>
  <div class="fbot"><span>© ${new Date(meta.builtAt).getFullYear()} HX-AIOA · 由 Agent 开发, 开源共建</span><span class="mono">构建于 ${meta.builtAt.slice(0, 10)} · ${meta.commit}</span></div>
</div></footer>`;
}

const SCRIPT = `<script>
(()=>{const n=document.getElementById('nav');
n.querySelector('[data-burger]').onclick=()=>n.classList.toggle('open');
n.querySelectorAll('.dd>button').forEach(b=>b.onclick=()=>{const d=b.parentElement;const o=d.classList.contains('open');n.querySelectorAll('.dd').forEach(x=>x.classList.remove('open'));if(!o)d.classList.add('open')});
document.addEventListener('click',e=>{if(!n.contains(e.target))n.querySelectorAll('.dd').forEach(x=>x.classList.remove('open'))});
document.querySelectorAll('[data-copy]').forEach(b=>b.onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(b.dataset.copy);b.textContent='已复制'});
const t=new URLSearchParams(location.search).get('theme');if(t)document.documentElement.dataset.theme=t;})();
</script>`;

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
${nav(base, cur)}
<main>${body}</main>
${footer(base, meta)}
${SCRIPT}
</body></html>`;
}

export { blob };
