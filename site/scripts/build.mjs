// 预渲染: 每个一级路由一个 HTML 到 site/dist; SITE_BASE 区分 GitHub Pages 子路径 (/HX-AIOA/) 与 CF Pages 根路径 (/)
// 另出 dist/preview.html: 全站单文件 (样式内联, # 路由), 给不能托管目录的地方预览
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { page } from "../src/layout.mjs";
import { home } from "../src/home.mjs";
import { features } from "../src/features.mjs";
import { plugins, docs, changelog, community, download } from "../src/pages.mjs";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(SITE, "dist");
const GEN = join(SITE, ".gen", "content.json");
const base = (process.env.SITE_BASE || "/").replace(/\/?$/, "/");

if (!existsSync(GEN)) {
  console.error("缺 .gen/content.json, 先跑 gen:content");
  process.exit(1);
}
const c = JSON.parse(readFileSync(GEN, "utf8"));
const meta = { builtAt: c.builtAt, commit: c.commit };
const DESC = "一个人的 All In One App: 消息总线 + Agent, 万物皆插件, 一套 Cloudflare 全私有部署。";

const ROUTES = [
  { path: "", cur: "home", title: "HX-AIOA · 一条长连接, 一个入口", body: (b) => home(b, c) },
  { path: "features/", cur: "features", title: "能力 · HX-AIOA", body: (b) => features(b, c) },
  { path: "plugins/", cur: "plugins", title: "插件市场 · HX-AIOA", body: (b) => plugins(b, c) },
  { path: "docs/", cur: "docs", title: "文档 · HX-AIOA", body: () => docs() },
  { path: "changelog/", cur: "changelog", title: "更新日志 · HX-AIOA", body: () => changelog(c) },
  { path: "community/", cur: "community", title: "社区 · HX-AIOA", body: () => community(c) },
  { path: "download/", cur: "download", title: "下载 · HX-AIOA", body: () => download(c) },
];

rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, "assets"), { recursive: true });
const CSS = ["tokens.gen.css", "style.css"];
for (const f of CSS) copyFileSync(join(SITE, "src", f), join(DIST, "assets", f));
const link = CSS.map((f) => `<link rel="stylesheet" href="${base}assets/${f}">`).join("");
for (const r of ROUTES) {
  const out = join(DIST, r.path, "index.html");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, page({ base, cur: r.cur, title: r.title, desc: DESC, body: r.body(base), meta, css: link }));
}
writeFileSync(join(DIST, "404.html"), page({ base, cur: "", title: "找不到页面 · HX-AIOA", desc: DESC, meta, css: link,
  body: `<section class="final"><div class="wrap"><h1>404</h1><p class="lead">这一页走丢了。</p><div class="cta"><a class="btn default" href="${base}">回首页</a></div></div></section>` }));

// 单文件预览: 链接写成 #/路由/锚点, 小脚本按 hash 切换段落
const pb = "#/";
const css = `<style>${CSS.map((f) => readFileSync(join(SITE, "src", f), "utf8")).join("\n")}</style>`;
const mains = ROUTES.map((r) => `<div data-route="${r.path}" hidden>${r.body(pb)}</div>`).join("\n");
const router = `<script>
(()=>{const show=()=>{const h=decodeURIComponent(location.hash.slice(2));const i=h.indexOf('#');const p=i<0?h:h.slice(0,i);const a=i<0?'':h.slice(i+1);
let hit=false;document.querySelectorAll('[data-route]').forEach(s=>{const on=s.dataset.route===p;s.hidden=!on;hit=hit||on});
if(!hit)document.querySelector('[data-route=""]').hidden=false;
document.querySelectorAll('.links>a,.links>.dd').forEach(x=>x.classList.remove('on'));
const cur=document.querySelector('.links>a[href="#/'+p+'"]');if(cur&&p)cur.classList.add('on');
document.getElementById('nav').classList.remove('open');document.querySelectorAll('.dd').forEach(x=>x.classList.remove('open'));
const t=a&&document.getElementById(a);(t?t:document.body).scrollIntoView();if(!t)scrollTo(0,0)};
addEventListener('hashchange',show);show();})();
</script>`;
const single = page({ base: pb, cur: "home", title: "HX-AIOA 官网预览", desc: DESC, meta, css, body: mains })
  .replace("</body>", `${router}</body>`);
writeFileSync(join(DIST, "preview.html"), single);
console.log(`build 完成: ${ROUTES.length} 个路由 + 404 + preview.html, base=${base}`);
