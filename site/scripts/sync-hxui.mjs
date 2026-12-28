// 官网与 App 同源 (#2220): 从仓库真源与锁定版本的包生成 site/src/icons.gen.mjs 与 site/src/tokens.gen.css, 生成物提交 (官网 CI 不装依赖)
// 用法: node site/scripts/sync-hxui.mjs [--check]   --check 只比对, 过期时退出码 1
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = join(SITE, "..");
const OUT_ICONS = join(SITE, "src", "icons.gen.mjs");
const OUT_TOKENS = join(SITE, "src", "tokens.gen.css");
const CHECK = process.argv.includes("--check");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const HEAD = "由 site/scripts/sync-hxui.mjs 生成, 请勿手改 (#2220)";

async function tgz(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`下载失败 ${r.status}: ${url}`);
  const buf = gunzipSync(Buffer.from(await r.arrayBuffer()));
  const files = new Map();
  const str = (a, b) => buf.toString("utf8", a, b).replace(/\0[\s\S]*$/, "");
  for (let off = 0; off + 512 <= buf.length; ) {
    const name = str(off, off + 100);
    if (!name) break;
    const size = parseInt(str(off + 124, off + 136).trim() || "0", 8);
    const prefix = str(off + 345, off + 500);
    const type = buf[off + 156];
    if (type === 48 || type === 0) files.set(prefix ? `${prefix}/${name}` : name, buf.subarray(off + 512, off + 512 + size));
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

// lucide 图标文件里的 node 数组: [["path", { d: "...", key: "..." }], ...]
function lucideNode(src, name) {
  const start = src.indexOf("node: [");
  if (start < 0) throw new Error(`读不出 lucide 图标 ${name}`);
  let depth = 0;
  let end = start + 6;
  let inStr = false;
  for (; end < src.length; end++) {
    const ch = src[end];
    if (ch === '"' && src[end - 1] !== "\\") inStr = !inStr;
    if (inStr) continue;
    if (ch === "[") depth++;
    if (ch === "]" && --depth === 0) break;
  }
  const nodes = JSON.parse(src.slice(start + 6, end + 1).replace(/([{,]\s*)([A-Za-z][\w-]*):/g, '$1"$2":'));
  return nodes.map(([tag, attrs]) => {
    const { key: _key, ...rest } = attrs;
    return [tag, rest];
  });
}

// 改过名的图标文件只有一行 export { default } from './新名.mjs', 跟过去
function lucideSrc(files, name, ver) {
  for (let n = name, hop = 0; hop < 3; hop++) {
    const f = files.get(`package/dist/esm/icons/${n}.mjs`);
    if (!f) break;
    const src = f.toString("utf8");
    const alias = /export \{ default \} from '\.\/([a-z0-9-]+)\.mjs'/.exec(src);
    if (!alias) return src;
    n = alias[1];
  }
  throw new Error(`lucide-react ${ver} 没有图标 ${name}`);
}

const paths = (ds) => ds.map((d) => ["path", { d }]);

// 官网代码里用到的图标名: ic("名字"), ic: "名字" 或 icon: "名字" (src 与 scripts 下的 .mjs)
function usedInSite() {
  const names = new Set();
  for (const dir of [join(SITE, "src"), join(SITE, "scripts")]) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".mjs") || f.endsWith(".gen.mjs")) continue;
      for (const m of readFileSync(join(dir, f), "utf8").matchAll(/\b(?:ic\(|ic:\s*|icon:\s*)"([a-z0-9-]+)"/g)) names.add(m[1]);
    }
  }
  return names;
}

function agentKinds() {
  const src = read("protocol/src/v1/agent-kinds.ts");
  const obj = (name) => {
    const m = new RegExp(`${name}[^=]*=\\s*\\{([^}]*)\\}`).exec(src);
    return Object.fromEntries([...m[1].matchAll(/(\w+):\s*"([^"]*)"/g)].map((x) => [x[1], x[2]]));
  };
  const label = obj("AGENT_FAMILY_LABEL");
  const tab = obj("CLOUD_MODE_TAB");
  const ids = [.../AGENT_KIND_IDS[^=]*=\s*\[([^\]]*)\]/.exec(src)[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  return ids.map((id) => {
    const re = new RegExp(`"?${id}"?:\\s*\\{\\s*family:\\s*"(\\w+)",\\s*(?:mode:\\s*"(\\w+)",\\s*)?label:[^,]+,\\s*line:\\s*"([^"]+)"`);
    const m = re.exec(src);
    if (!m) throw new Error(`读不出 Agent 种类 ${id}`);
    return { id, family: m[1], title: m[2] ? `${label[m[1]]} · ${tab[m[2]]}` : label[m[1]], line: m[3] };
  });
}

function aioaOverrides(theme) {
  const pal = theme.android.palette;
  const out = {};
  for (const [k, v] of Object.entries(theme.web.skins.ink.dark)) {
    if (!k.startsWith("--")) continue;
    const [group, key] = String(v).split(".");
    out[k.slice(2)] = pal[group]?.[key] ?? v;
  }
  return out;
}

const bez = (a) => `cubic-bezier(${a.join(", ")})`;

function tokensCss(tokens, theme, version) {
  const colors = { ...tokens.colors.dark, ...tokens.skins.ink.dark, ...aioaOverrides(theme) };
  const lines = [`/* ${HEAD}: @hx/ui ${version} ink 暗色 + design/theme.json web.skins.ink.dark (与 Web 端运行时同值); 只有暗色 */`, ":root {", "  color-scheme: dark;"];
  for (const [k, v] of Object.entries(colors)) lines.push(`  --${k}: ${v};`);
  for (const [k, v] of Object.entries(tokens.radius)) lines.push(`  --radius-${k}: ${v}px;`);
  for (const [k, v] of Object.entries(tokens.motion.duration)) lines.push(`  --dur-${k}: ${v}ms;`);
  for (const [k, v] of Object.entries(tokens.motion.easing)) lines.push(`  --ease-${k}: ${bez(v)};`);
  for (const [k, v] of Object.entries(tokens.font)) lines.push(`  --font-${k}: ${v};`);
  // 字号阶, 字距, 毛玻璃, 投影从 @hx/ui 2.29.0 起进 tokens.json; 锁定的版本没有时不输出, 由 tokens.site.css 补
  for (const [k, v] of Object.entries(tokens.type?.size ?? {})) lines.push(`  --text-${k}: ${v};`);
  for (const [k, v] of Object.entries(tokens.type?.tracking ?? {})) lines.push(`  --tracking-${k}: ${v};`);
  for (const [k, v] of Object.entries(tokens.blur ?? {})) lines.push(`  --blur-${k}: ${v}px;`);
  for (const [k, v] of Object.entries(tokens.shadow?.skins?.ink?.dark ?? tokens.shadow?.dark ?? {})) lines.push(`  --shadow-${k}: ${v};`);
  lines.push("}", "");
  return lines.join("\n");
}

async function build() {
  const lucideVer = /lucide-react@(\d+\.\d+\.\d+):/.exec(read("pnpm-lock.yaml"))?.[1];
  if (!lucideVer) throw new Error("pnpm-lock.yaml 里没找到 lucide-react 版本");
  const hxVer = JSON.parse(read("design/hx-ui.lock.json")).version;
  const kit = await import(pathToFileURL(join(ROOT, "protocol/src/v1/ui-kit.ts")).href);
  const { BRANDS } = await import(pathToFileURL(join(ROOT, "client/web/src/agentgui/brands.ts")).href);
  const plugins = JSON.parse(read("plugins/index.json")).plugins ?? [];

  const want = new Set([...Object.values(kit.FN_ICON), ...plugins.map((p) => p.icon).filter(Boolean), ...usedInSite()]);
  const [lucide, hx] = await Promise.all([
    tgz(`https://registry.npmjs.org/lucide-react/-/lucide-react-${lucideVer}.tgz`),
    tgz(`https://github.com/HengXin666/HX-UI/releases/download/v${hxVer}/hx-ui-${hxVer}.tgz`),
  ]);
  const icons = {};
  for (const name of [...want].sort()) {
    if (kit.CUSTOM_GLYPHS[name]) {
      icons[name] = paths(kit.CUSTOM_GLYPHS[name]);
      continue;
    }
    icons[name] = lucideNode(lucideSrc(lucide, name, lucideVer), name);
  }
  const tokens = JSON.parse(hx.get("package/dist/tokens.json").toString("utf8"));
  const comps = JSON.parse(hx.get("package/dist/components.json").toString("utf8")).components;
  const variants = Object.fromEntries(["button", "badge", "chip"].map((k) => [k, comps[k]?.variant ?? []]));
  const brands = Object.fromEntries(Object.entries(BRANDS).map(([k, b]) => [k, { title: b.title, ...(b.color ? { color: b.color } : {}), ...(b.evenodd ? { evenodd: true } : {}), d: b.d }]));
  const pluginIcons = Object.fromEntries(plugins.map((p) => [p.id, p.icon ?? ""]));

  const js = [
    `// ${HEAD}`,
    `// 来源: lucide-react ${lucideVer} (与 Web 同版本), protocol/src/v1/ui-kit.ts FN_ICON 与 CUSTOM_GLYPHS, client/web/src/agentgui/brands.ts, protocol/src/v1/agent-kinds.ts, plugins/index.json, @hx/ui ${hxVer} components.json`,
    `export const SOURCE = ${JSON.stringify({ lucide: lucideVer, hxui: hxVer })};`,
    `export const FN = ${JSON.stringify(kit.FN_ICON, null, 1)};`,
    `export const CUSTOM = ${JSON.stringify(Object.keys(kit.CUSTOM_GLYPHS))};`,
    `export const PLUGIN_ICON = ${JSON.stringify(pluginIcons, null, 1)};`,
    `export const AGENT_KINDS = ${JSON.stringify(agentKinds(), null, 1)};`,
    `export const VARIANTS = ${JSON.stringify(variants)};`,
    "export const ICONS = {",
    ...Object.entries(icons).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`),
    "};",
    "export const BRANDS = {",
    ...Object.entries(brands).map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`),
    "};",
    "",
  ].join("\n");
  return { js, css: tokensCss(tokens, JSON.parse(read("design/theme.json")), hxVer), count: Object.keys(icons).length, brands: Object.keys(brands).length };
}

const out = await build();
const files = [[OUT_ICONS, out.js], [OUT_TOKENS, out.css]];
if (CHECK) {
  const stale = files.filter(([f, s]) => {
    try {
      return readFileSync(f, "utf8") !== s;
    } catch {
      return true;
    }
  });
  if (stale.length) {
    console.error(`官网生成物过期: ${stale.map(([f]) => f.slice(ROOT.length + 1)).join(", ")}; 跑 node site/scripts/sync-hxui.mjs 后提交`);
    process.exit(1);
  }
  console.log(`sync-hxui --check 通过: 图标 ${out.count}, 品牌 ${out.brands}`);
} else {
  for (const [f, s] of files) writeFileSync(f, s);
  console.log(`sync-hxui 已生成: 图标 ${out.count}, 品牌 ${out.brands}`);
}
