#!/usr/bin/env node
// 两端色板对比入口 (#500) 的 Web 一半: 用 HX-UI 主题 CSS 与 theme.gen.css 在 Chromium 里画语义令牌色板 (每个皮肤 x 明暗),
// 并核对浏览器算出的锁定皮肤色值与 check:theme 的解析 (docs/api/theme.md 的两端色值表) 一致; 安卓一半是 ThemePaletteShotTest
//   node tools/theme/palette-shot.mjs [输出目录]    CHROMIUM 指定浏览器, 默认 chromium
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MODES, webColors } from "./compare.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = resolve(process.argv[2] ?? join(tmpdir(), "theme-palette"));
const BROWSER = process.env.CHROMIUM ?? "chromium";
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const theme = read("design/theme.json");
const hx = read("client/web/node_modules/@hx/ui/dist/tokens.json");
const skin = read("design/hx-ui.lock.json").skin;
const tokens = Object.keys(theme.tokens).filter((k) => !k.startsWith("$"));
const kebab = (t) => t.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`);
const css = (p) => `<link rel="stylesheet" href="${pathToFileURL(join(ROOT, p))}">`;
const skins = [skin, ...Object.keys(hx.skins).filter((s) => s !== skin)];

const panels = skins.flatMap((s) => MODES.map((m) => {
  const cells = tokens.map((t) => `<div class="cell"><i style="background:var(--sem-${kebab(t)})" data-t="${t}"></i><span>${t} <b></b></span></div>`);
  return `<div class="panel ${m}" data-theme="${s}" data-key="${s}.${m}"><h3>web ${s} ${m}</h3>${cells.join("")}</div>`;
}));
const html = `<!doctype html><html><head><meta charset="utf-8">${css("client/web/node_modules/@hx/ui/dist/styles/theme.css")}${css("client/web/src/theme.gen.css")}
<style>body{margin:0;padding:6px;background:#808080;font:11px monospace}.panel{display:inline-block;vertical-align:top;margin:4px;padding:8px;width:220px;background:var(--sem-background);color:var(--sem-text)}
h3{margin:0 0 4px;font-size:11px}.cell{display:flex;align-items:center;gap:6px;height:22px}i{display:block;width:40px;height:18px}#out{display:none}</style></head><body>${panels.join("")}
<pre id="out"></pre><script>
const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
const hex = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase() + (a === 255 ? "" : a.toString(16).padStart(2, "0").toUpperCase()); };
const out = {};
for (const p of document.querySelectorAll(".panel")) for (const i of p.querySelectorAll("i")) {
  const v = hex(getComputedStyle(i).backgroundColor); i.nextElementSibling.querySelector("b").textContent = v; (out[p.dataset.key] ??= {})[i.dataset.t] = v; }
document.getElementById("out").textContent = JSON.stringify(out);
</script></body></html>`;

mkdirSync(OUT, { recursive: true });
const page = join(OUT, "web-palette.html");
writeFileSync(page, html);
const flags = ["--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--virtual-time-budget=3000"];
const dom = execFileSync(BROWSER, [...flags, "--dump-dom", pathToFileURL(page).href], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const got = JSON.parse(dom.match(/<pre id="out">([^<]*)<\/pre>/)[1].replaceAll("&quot;", '"'));
const rows = Math.ceil((skins.length * MODES.length) / 6);
execFileSync(BROWSER, [...flags, `--window-size=1480,${rows * 460 + 20}`, `--screenshot=${join(OUT, "web-palette.png")}`, pathToFileURL(page).href], { stdio: "ignore" });

const channels = (h) => (h.padEnd(9, "F").slice(1).match(/../g) ?? []).map((x) => parseInt(x, 16));
const bad = MODES.flatMap((m) => {
  const want = webColors(theme, hx, skin, m);
  return tokens.filter((t) => channels(want[t]).some((v, i) => Math.abs(v - channels(got[`${skin}.${m}`][t])[i]) > 2)).map((t) => `${skin} ${m} ${t}: 浏览器 ${got[`${skin}.${m}`][t]}, check:theme 解析 ${want[t]}`);
});
writeFileSync(join(OUT, "web-palette.json"), JSON.stringify(got, null, 2) + "\n");
console.log(`已出 ${join(OUT, "web-palette.png")} (${skins.length} 个皮肤 x 明暗)`);
if (bad.length) {
  console.error(bad.join("\n"));
  process.exit(1);
}
console.log(`${skin} 的浏览器色值与 check:theme 解析一致`);
