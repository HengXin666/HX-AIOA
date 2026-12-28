// 预渲染: 每个路由一个 HTML 到 site/dist; SITE_BASE 区分 GitHub Pages 子路径 (/HX-AIOA/) 与 CF Pages 根路径 (/)
// 样式拼成 assets/site.css, 脚本拼成 assets/site.js, 文档搜索索引 assets/search.json (按需加载)
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, copyFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { page } from "../src/layout.mjs";
import { home, POSITIONING } from "../src/home.mjs";
import { features } from "../src/features.mjs";
import { market, pluginPage } from "../src/plugins.mjs";
import { docsHome, docPage, palette } from "../src/docs-pages.mjs";
import { changelog } from "../src/changelog.mjs";
import { community, contributorsPage } from "../src/community.mjs";
import { download } from "../src/download.mjs";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(SITE, "dist");
const GEN = join(SITE, ".gen");
const base = (process.env.SITE_BASE || "/").replace(/\/?$/, "/");
// tokens.site.css 是待进 HX-UI 的令牌, 发版并 sync 后从这里删掉
const CSS = ["tokens.gen.css", "tokens.site.css", "style.css", "home.css", "pages.css", "docs.css"];
const JS = ["core.js", "home.js", "changelog.js", "market.js", "people.js", "docs.js", "palette.js"];

for (const f of ["content.json", "docs.json"]) {
  if (!existsSync(join(GEN, f))) {
    console.error(`缺 .gen/${f}, 先跑 node site/scripts/gen-content.mjs`);
    process.exit(1);
  }
}
const c = JSON.parse(readFileSync(join(GEN, "content.json"), "utf8"));
const d = JSON.parse(readFileSync(join(GEN, "docs.json"), "utf8"));
for (const doc of d.docs) doc.html = doc.html.replaceAll('href="@docs/', `href="${base}docs/`);

rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, "assets"), { recursive: true });
writeFileSync(join(DIST, "assets", "site.css"), CSS.map((f) => readFileSync(join(SITE, "src", f), "utf8")).join("\n"));
writeFileSync(join(DIST, "assets", "site.js"), JS.map((f) => `(() => {\n${readFileSync(join(SITE, "src", "client", f), "utf8")}\n})();`).join("\n"));
for (const f of readdirSync(join(SITE, "assets"))) copyFileSync(join(SITE, "assets", f), join(DIST, "assets", f));
const index = d.docs.map((x) => ({ t: x.title, u: `docs/${x.slug}/`, g: d.groups.find((g) => g.id === x.group)?.title ?? "", h: x.headings.map((h) => [h.id, h.text]), b: x.text }));
writeFileSync(join(DIST, "assets", "search.json"), JSON.stringify(index));

const css = `<link rel="stylesheet" href="${base}assets/site.css">`;
const js = `<script src="${base}assets/site.js" defer></script>`;
const pal = palette(base, d);
const write = (path, title, cur, body, desc = POSITIONING) => {
  const out = join(DIST, path, "index.html");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, page({ base, cur, title, desc, body, c, css, js, palette: pal }));
};

write("", "HX-AIOA · 一条长连接, 一个入口", "home", home(base, c));
write("features/", "能力 · HX-AIOA", "features", features(base, c));
write("plugins/", "插件市场 · HX-AIOA", "plugins", market(base, c));
for (const p of c.plugins) write(`plugins/${p.id}/`, `${p.name} · 插件市场 · HX-AIOA`, "plugins", pluginPage(base, c, p), p.summary);
write("docs/", "文档 · HX-AIOA", "docs", docsHome(base, d));
for (const doc of d.docs) write(`docs/${doc.slug}/`, `${doc.title} · 文档 · HX-AIOA`, "docs", docPage(base, d, doc), doc.desc || POSITIONING);
write("changelog/", "更新日志 · HX-AIOA", "changelog", changelog(base, c));
write("community/", "社区 · HX-AIOA", "community", community(base, c));
write("contributors/", "贡献者 · HX-AIOA", "community", contributorsPage(base, c));
write("download/", "下载 · HX-AIOA", "download", download(base, c));
writeFileSync(join(DIST, "404.html"), page({ base, cur: "", title: "找不到页面 · HX-AIOA", desc: POSITIONING, c, css, js, palette: pal,
  body: `<section class="final"><div class="wrap"><div class="stage fin"><h2>404</h2><p class="lead">这一页走丢了, 试试 <kbd>⌘K</kbd> 搜文档。</p><div class="hero-cta"><a class="btn default lg" href="${base}"><span>回首页</span></a></div></div></div></section>` }));
const pages = 8 + c.plugins.length + d.docs.length;
console.log(`build 完成: ${pages} 个页面 + 404, base=${base}`);
