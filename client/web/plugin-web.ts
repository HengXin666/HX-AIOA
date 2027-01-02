// 插件自带前端的构建与分发 (#2624, 契约 B, 设计 docs/design/plugin-frontend.md): 随 `pnpm -C client/web build` 把
// plugins/<id>/web/*.html (清单 contributes.frontends 的 entry) 各自打成 dist/plugin-web/<id>/<版本>/, 并往 dist/_headers 追加
// 该前缀的 CSP (图片域名来自清单 net: 权限) 与长缓存; dev / preview 下同一前缀从 dist 读并带同样的头。宿主代码不出现任何插件 id
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { build, type Connect, type Plugin } from "vite";
import { FRONTEND_ENTRY_RE, PLUGIN_FRONTENDS_POINT, PLUGIN_WEB_ROOT, frontendAllow, frontendCsp } from "../../protocol/src/v1/plugin-frontend";
import { PERM_WEBVIEW } from "../../protocol/src/v1/plugin-v2";

const HERE = import.meta.dirname;
const REPO = resolve(HERE, "../..");
const SDK = join(HERE, "src/frame-sdk/index.ts");
const SELF = join(HERE, "plugin-web.ts");
// 插件前端的裸导入 (react, @hx/ui ...) 一律按 Web 端的依赖解析: 版本与宿主一致, 插件目录不用装依赖
const HOST_IMPORTER = join(HERE, "src/main.tsx");
const HOST_CSS = join(HERE, "src/index.css");
export const SDK_ALIAS = "@hx-aioa/frame-sdk";
const VERSION_RE = /^[\w.+-]{1,32}$/;
const OUT_SEG = "plugin-web";
const IMMUTABLE = "public, max-age=31536000, immutable";

export type PluginWeb = { id: string; version: string; dir: string; entries: string[]; perms: string[]; allow: string[]; csp: string };
type Manifest = { id?: unknown; version?: unknown; permissions?: unknown; contributes?: Record<string, { entry?: unknown; call?: { path?: unknown } }[]> };

/** 插件目录: 仓库 plugins/ 与 AIOA_PLUGIN_WEB_DIRS (逗号分隔, 私有源要带前端时指过来)。 */
export function pluginRoots(): string[] {
  return [join(REPO, "plugins"), ...(process.env.AIOA_PLUGIN_WEB_DIRS ?? "").split(",").filter(Boolean).map((d) => resolve(d))];
}

/** 扫出带前端包的插件: 清单有 frontends, 有 ui.webview 权限, entry 合法且文件在。清单别的错由 check:plugins 报, 这里只跳过。 */
export function scanPluginWeb(roots: string[] = pluginRoots()): PluginWeb[] {
  const out: PluginWeb[] = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const name of readdirSync(root)) {
      const file = join(root, name, "plugin.json");
      if (!existsSync(file)) continue;
      const m = JSON.parse(readFileSync(file, "utf8")) as Manifest;
      const perms = Array.isArray(m.permissions) ? m.permissions.filter((p): p is string => typeof p === "string") : [];
      const decls = m.contributes?.[PLUGIN_FRONTENDS_POINT] ?? [];
      if (typeof m.id !== "string" || typeof m.version !== "string" || !VERSION_RE.test(m.version) || !decls.length || !perms.includes(PERM_WEBVIEW)) continue;
      const dir = join(root, name);
      const entries = [...new Set(decls.map((d) => d.entry).filter((e): e is string => typeof e === "string" && FRONTEND_ENTRY_RE.test(e) && existsSync(join(dir, e))))];
      if (!entries.length) continue;
      const paths = (m.contributes?.actions ?? []).map((a) => a.call?.path).filter((p): p is string => typeof p === "string");
      out.push({ id: m.id, version: m.version, dir, entries, perms, allow: frontendAllow(paths), csp: frontendCsp(perms) });
    }
  }
  return out;
}

/** 给宿主的构建信息 (__PLUGIN_WEB__): 只带宿主要用的字段。 */
export const pluginWebInfo = (list: PluginWeb[]) => Object.fromEntries(list.map((p) => [p.id, { version: p.version, perms: p.perms, allow: p.allow }]));

const prefixOf = (p: Pick<PluginWeb, "id" | "version">) => `${PLUGIN_WEB_ROOT}/${p.id}/${p.version}/`;

type Resolve = (id: string, importer?: string) => Promise<string | undefined>;
const isBare = (s: string) => !s.startsWith("\0") && !s.includes(":") && /^[@a-z]/i.test(s);

/** JS 的裸导入经 pre 插件, CSS 里的 @import (Tailwind, @hx/ui 样式) 经别名的 customResolver (CSS 解析器只走别名), 都按宿主解析。 */
function hostDeps(): { plugin: Plugin; alias: { find: RegExp; replacement: string; customResolver: (s: string, importer?: string) => Promise<string | null> } } {
  let js: Resolve | null = null;
  let css: Resolve | null = null;
  const busy = new Set<string>();
  const plugin: Plugin = {
    name: "aioa-plugin-web-deps",
    enforce: "pre",
    configResolved(c) {
      // plugin-react 的 dedupe 让 react 从插件目录找 (那里没装依赖); 这里本来就统一按宿主解析, 等于已去重
      (c.resolve.dedupe as string[]).length = 0;
      js = c.createResolver({ tryIndex: true });
      css = c.createResolver({ mainFields: ["style"], conditions: ["style"], extensions: [".css"], tryIndex: false, preferRelative: false });
    },
    async resolveId(source, importer) {
      if (!importer || !js || !isBare(source)) return null;
      return (await js(source, HOST_IMPORTER)) ?? null;
    },
  };
  const alias = {
    find: /^[@a-z][^:]*$/i,
    replacement: "$&",
    // Tailwind 的 CSS 解析器给的 importer 是占位的 .ts, 所以不看 importer, 只认解析出 .css 的
    // 解析器自己也走别名, 同一个 id 重入时放过, 不然无限递归
    customResolver: async (s: string) => {
      if (!css || busy.has(s)) return null;
      busy.add(s);
      try {
        const r = await css(s, HOST_CSS);
        return r?.endsWith(".css") ? r : null;
      } finally {
        busy.delete(s);
      }
    },
  };
  return { plugin, alias };
}

/** 打一个插件的前端包到 <outDir>/plugin-web/<id>/<版本>/。 */
export async function buildPluginWeb(p: PluginWeb, outDir: string): Promise<void> {
  const web = join(p.dir, "web");
  const deps = hostDeps();
  await build({
    configFile: false,
    root: web,
    base: prefixOf(p),
    logLevel: "warn",
    plugins: [deps.plugin, react(), tailwind()],
    resolve: { alias: [{ find: SDK_ALIAS, replacement: SDK }, deps.alias] },
    // 宿主依赖在 client/web 下, 要允许读
    server: { fs: { allow: [REPO] } },
    build: {
      outDir: resolve(outDir, OUT_SEG, p.id, p.version),
      emptyOutDir: true,
      target: "es2022",
      // CSP 不许 connect, 不要预加载 polyfill 的 fetch
      modulePreload: false,
      sourcemap: false,
      rollupOptions: { input: p.entries.map((e) => join(p.dir, e)) },
    },
  });
}

/** 该前缀的静态头 (Cloudflare _headers 格式): CSP, 不可变长缓存; 不透明源的 iframe 拉模块脚本与字体走 CORS, 要 ACAO。 */
export function headersOf(p: PluginWeb): Record<string, string> {
  return { "Content-Security-Policy": p.csp, "Cache-Control": IMMUTABLE, "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
}
export const headersBlock = (p: PluginWeb): string =>
  `\n# 插件自带前端 ${p.id} (#2624, 从清单生成)\n${prefixOf(p)}*\n${Object.entries(headersOf(p))
    .map(([k, v]) => `  ${k}: ${v}`)
    .join("\n")}\n`;

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };

/** dev / preview: /plugin-web/* 从 dist 读 (先跑一次 pnpm -C client/web build), 带与部署一样的头。 */
function serveDist(list: () => PluginWeb[], dist: string): Connect.NextHandleFunction {
  return (req, res, next) => {
    const url = (req.url ?? "").split("?")[0]!;
    if (!url.startsWith(`${PLUGIN_WEB_ROOT}/`)) return next();
    const p = list().find((x) => url.startsWith(prefixOf(x)));
    const file = resolve(dist, `.${decodeURIComponent(url)}`);
    if (!p || !file.startsWith(join(dist, OUT_SEG) + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = 404;
      return res.end("没有这个插件前端文件 (先跑 pnpm -C client/web build)");
    }
    for (const [k, v] of Object.entries(headersOf(p))) res.setHeader(k, v);
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream");
    res.end(readFileSync(file));
  };
}

/** 接进 Web 端 vite: 定义 __PLUGIN_WEB__, 构建结束后打插件前端并写头, dev / preview 提供 /plugin-web/*。 */
export function pluginWeb(outDir = join(HERE, "dist")): Plugin {
  let list = scanPluginWeb();
  let building = false;
  return {
    name: "aioa-plugin-web",
    config: () => ({ define: { __PLUGIN_WEB__: JSON.stringify(pluginWebInfo(list)) } }),
    configResolved(c) {
      building = c.command === "build";
    },
    buildStart() {
      list = scanPluginWeb();
    },
    closeBundle() {
      if (!building || !list.length) return;
      // 另起进程打: 主构建的模块图还在本进程堆里, 接着打会超默认堆 (约 2 GB, CI 同量级) 被杀
      const r = spawnSync(process.execPath, ["--import", "tsx", SELF, outDir], { cwd: HERE, stdio: "inherit" });
      if (r.status !== 0) throw new Error(`插件自带前端构建失败 (退出码 ${r.status ?? r.signal})`);
      const headers = join(outDir, "_headers");
      if (existsSync(headers)) appendFileSync(headers, list.map(headersBlock).join(""));
      console.log(`插件自带前端: ${list.map((p) => `${p.id}@${p.version}`).join(", ")}`);
    },
    configureServer: (s) => void s.middlewares.use(serveDist(() => list, outDir)),
    configurePreviewServer: (s) => void s.middlewares.use(serveDist(() => list, outDir)),
  };
}

// 子进程入口 (closeBundle 起的): node --import tsx plugin-web.ts <outDir>
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  for (const p of scanPluginWeb()) await buildPluginWeb(p, process.argv[2] ?? join(HERE, "dist"));
}
