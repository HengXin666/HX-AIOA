#!/usr/bin/env node
// DO 全局单例总线守门 (#1672): 寻址 DO 与接 WS 只许在总线文件里, DO 类只许白名单里的
//   1. 代码: server/src 非测试脚本里 idFromName / idFromString / newUniqueId / getByName / acceptWebSocket 只许出现在 BUS
//   2. 代码: extends DurableObject 的类只许 DO_CLASSES
//   3. wrangler: [[durable_objects.bindings]] 的 class_name 只许 DO_CLASSES, 不许 script_name 借别的 Worker 的 DO
//   4. wrangler: [[migrations]] 的 new_classes / new_sqlite_classes / renamed_classes / transferred_classes 只许落到 DO_CLASSES
//   5. 代码: 不走休眠的 ws.accept() 只许在 Worker 侧收 Hub 回的客户端那头 (ACCEPT_OK), DO 里接 WS 只能 acceptWs
//   6. 代码: HxoaWatcher (WATCHER) 是白名单定时器: 无 WS, 无业务表, 只经总线调 mainHub; 约束见 docs/design/do-single-bus.md
//   扫描范围: server/src, plugins, services 的非测试脚本
//   node tools/check-do-bus.mjs              核对当前树
//   node tools/check-do-bus.mjs --self-test  规则正反例自测
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const BUS = "server/src/bus/hub-bus.ts";
// HxoaWatcher 留在独立 DO 还是并回 Hub 还没定 (#1672), 先写进白名单, 处置另议
export const DO_CLASSES = ["Hub", "HxoaWatcher"];
const SRC = "server/src/";
const ROOTS = [SRC, "plugins/", "services/"];
export const WATCHER = "server/src/hxoa/watcher.ts";
const ACCEPT_OK = ["server/src/ctx/listen-worker.ts"];
const DOC = "docs/design/do-single-bus.md";
const WRANGLER = "server/wrangler.toml";
const SCRIPT = /\.(ts|mts|cts|js|mjs)$/;
const TEST = /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[cm]?[jt]s$/;
const ADDRESS = /\b(idFromName|idFromString|newUniqueId|getByName|acceptWebSocket)\b/g;
const RAW_ACCEPT = /\.accept\(\s*\)/g;
// Watcher 不许有的: 接 WS 与 WS 回调, DO 的 fetch 入口, SQL 业务表; 别的寻址由总线引入只许 mainHub 管
const WATCHER_BAN = /\b(acceptWs|WebSocketPair|webSocketMessage|webSocketClose|webSocketError)\b|\basync\s+fetch\s*\(|\.sql\b|\bsql\.exec\b/g;
const BUS_IMPORT = /import\s*\{([^}]*)\}\s*from\s*["'][./]*bus\/hub-bus["']/g;
const DO_CLASS = /\bclass\s+(\w+)\s+extends\s+DurableObject\b/g;
const MIGRATION_KEYS = ["new_classes", "new_sqlite_classes"];
const MOVE_KEYS = ["renamed_classes", "transferred_classes"];

export const inScope = (f) => ROOTS.some((r) => f.startsWith(r)) && SCRIPT.test(f) && !TEST.test(f) && !f.endsWith(".d.ts");

/** 一个源文件的违规: 总线外的寻址与接 WS, 白名单外的 DO 类。 */
export function scanSource(file, text) {
  const out = [];
  text.split("\n").forEach((line, i) => {
    if (file !== BUS) for (const m of line.matchAll(ADDRESS)) out.push(`${file}:${i + 1} 用了 ${m[1]}: 寻址 DO 与接 WS 只许在 ${BUS} (mainHub / userHub / watcher / isMainHub / acceptWs), 见 ${DOC}`);
    if (!ACCEPT_OK.includes(file)) for (const _ of line.matchAll(RAW_ACCEPT)) out.push(`${file}:${i + 1} 用了不休眠的 accept(): DO 里接 WS 只能经 ${BUS} 的 acceptWs, 见 ${DOC}`);
    if (file === WATCHER) for (const m of line.matchAll(WATCHER_BAN)) out.push(`${file}:${i + 1} HxoaWatcher 用了 ${m[0].trim()}: 它是白名单定时器, 无 WS, 无业务表, 只经总线调 mainHub, 见 ${DOC}`);
    for (const m of line.matchAll(DO_CLASS)) if (!DO_CLASSES.includes(m[1])) out.push(`${file}:${i + 1} 新的 DO 类 ${m[1]}: DO 类只许 ${DO_CLASSES.join(", ")}, 要加先改 ${DOC} 的白名单`);
  });
  if (file === WATCHER)
    for (const m of text.matchAll(BUS_IMPORT))
      for (const name of m[1].split(",").map((x) => x.replace(/^\s*type\s+/, "").trim()).filter(Boolean)) if (name !== "mainHub") out.push(`${file} 从总线引入了 ${name}: HxoaWatcher 只许引入 mainHub, 见 ${DOC}`);
  return out;
}

// 只认本仓 wrangler.toml 用到的写法: [[表]] 段, key = "x" 或 key = ["a", "b"], renamed_classes = [{ from = "a", to = "b" }]
function sections(toml) {
  const out = [];
  let cur = null;
  for (const raw of toml.split("\n")) {
    const line = raw.replace(/#.*$/, "").trim();
    const head = line.match(/^\[\[?([^\]]+)\]\]?$/);
    if (head) out.push((cur = { name: head[1].trim(), body: "" }));
    else if (cur) cur.body += line + "\n";
  }
  return out;
}
const strings = (s) => [...(s ?? "").matchAll(/"([^"]*)"/g)].map((m) => m[1]);
const field = (body, key) => body.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, "m"))?.[1];

/** wrangler.toml 的违规: 白名单外的绑定类, 借别的脚本的 DO, 迁移里偷加的类。 */
export function scanWrangler(toml) {
  const out = [];
  for (const s of sections(toml)) {
    if (s.name === "durable_objects.bindings") {
      const cls = strings(field(s.body, "class_name"))[0];
      if (!cls || !DO_CLASSES.includes(cls)) out.push(`${WRANGLER} 绑定了 DO 类 ${cls ?? "(空)"}: 只许 ${DO_CLASSES.join(", ")}`);
      if (field(s.body, "script_name")) out.push(`${WRANGLER} 的 DO 绑定 ${cls} 带 script_name: 不许借别的 Worker 的 DO`);
    }
    if (s.name === "migrations") {
      const tag = strings(field(s.body, "tag"))[0] ?? "(无 tag)";
      for (const k of MIGRATION_KEYS) for (const c of strings(field(s.body, k))) if (!DO_CLASSES.includes(c)) out.push(`${WRANGLER} 迁移 ${tag} 的 ${k} 加了 ${c}: 迁移不许加白名单外的 DO 类`);
      for (const k of MOVE_KEYS) for (const m of (field(s.body, k) ?? "").matchAll(/\bto\s*=\s*"([^"]*)"/g)) if (!DO_CLASSES.includes(m[1])) out.push(`${WRANGLER} 迁移 ${tag} 的 ${k} 落到 ${m[1]}: 只许 ${DO_CLASSES.join(", ")}`);
    }
  }
  return out;
}

export function run(files, read) {
  return [...files.filter(inScope).flatMap((f) => scanSource(f, read(f))), ...scanWrangler(read(WRANGLER))];
}

function selfTest() {
  const ok = (name, got, want) => ({ name, pass: got.length === want, got });
  const good = `[[durable_objects.bindings]]\nname = "HUB"\nclass_name = "Hub"\n[[durable_objects.bindings]]\nname = "HXOA_WATCH"\nclass_name = "HxoaWatcher"\n[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["Hub"]\n[[migrations]]\ntag = "v2"\nnew_sqlite_classes = ["HxoaWatcher"] # 注释里的 "Evil" 不算\n`;
  const cases = [
    ok("总线文件里寻址与接 WS 放行", scanSource(BUS, "env.HUB.get(env.HUB.idFromName(HUB_NAME));\nhost.acceptWebSocket(server, tags);"), 0),
    ok("改调总线的业务文件放行", scanSource("server/src/index.ts", "const hub = mainHub(env);\nacceptWs(host, server, tags);"), 0),
    ok("总线外 idFromName 拦", scanSource("server/src/index.ts", "env.HUB.get(env.HUB.idFromName(HUB_NAME));"), 1),
    ok("总线外 idFromString 拦", scanSource("server/src/x.ts", "ns.get(ns.idFromString(id));"), 1),
    ok("总线外 newUniqueId 拦", scanSource("server/src/x.ts", "ns.newUniqueId()"), 1),
    ok("总线外 getByName 拦", scanSource("server/src/x.ts", "env.HUB.getByName(\"main\")"), 1),
    ok("总线外 acceptWebSocket 拦", scanSource("server/src/ctx/listen.ts", "host.acceptWebSocket(server, [tag]);"), 1),
    ok("注释与字符串里提到也拦", scanSource("server/src/x.ts", "// 用 idFromName 寻址"), 1),
    ok("白名单 DO 类放行", scanSource("server/src/hub.ts", "export class Hub extends DurableObject<Env> {"), 0),
    ok("新 DO 类拦", scanSource("server/src/x.ts", "export class Evil extends DurableObject<Env> {"), 1),
    ok("DO 里不休眠的 accept() 拦", scanSource("server/src/ctx/stream.ts", "server.accept();"), 1),
    ok("Worker 侧收客户端那头的 accept() 放行", scanSource("server/src/ctx/listen-worker.ts", "ws.accept();"), 0),
    ok("插件与服务里新寻址也拦", [...scanSource("plugins/x/server/a.ts", "ns.idFromName(\"a\")"), ...scanSource("services/ev-store/src/a.ts", "class E extends DurableObject {")].length === 2 ? [] : [1], 0),
    ok("现有 Watcher 写法放行", scanSource(WATCHER, `import { mainHub } from "../bus/hub-bus";\nconst hub = mainHub(this.env);\nnew HxoaService(this.env, undefined as unknown as SqlStorage, c.u);\nawait this.store.get(KEY);`), 0),
    ok("Watcher 接 WS 拦", scanSource(WATCHER, `import { acceptWs, mainHub } from "../bus/hub-bus";\nacceptWs(this.ctx, server, []);`), 3),
    ok("Watcher 加 fetch 入口拦", scanSource(WATCHER, "override async fetch(req: Request) {"), 1),
    ok("Watcher 建业务表拦", scanSource(WATCHER, "this.ctx.storage.sql.exec(\"CREATE TABLE t (a)\");"), 1),
    ok("Watcher 寻址子号 Hub 拦", scanSource(WATCHER, `import { mainHub, userHub } from "../bus/hub-bus";`), 1),
    ok("别的文件不按 Watcher 管", scanSource("server/src/hub.ts", "const [c, s] = Object.values(new WebSocketPair());"), 0),
    ok("测试文件不扫", [inScope("server/test/a.test.ts"), inScope("server/src/a.test.ts"), inScope("server/src/a.d.ts")].filter(Boolean), 0),
    ok("server/src, plugins, services 脚本都扫", [inScope("server/src/a.ts"), inScope("server/src/b/c.mts"), inScope("plugins/p/a.ts"), inScope("services/s/src/a.ts"), inScope("client/web/a.ts")].filter(Boolean), 4),
    ok("现有 wrangler 放行", scanWrangler(good), 0),
    ok("绑定新 DO 类拦", scanWrangler(good + `[[durable_objects.bindings]]\nname = "EVIL"\nclass_name = "Evil"\n`), 1),
    ok("借别的脚本的 DO 拦", scanWrangler(`[[durable_objects.bindings]]\nname = "HUB"\nclass_name = "Hub"\nscript_name = "other"\n`), 1),
    ok("迁移偷加新类拦", scanWrangler(good + `[[migrations]]\ntag = "v3"\nnew_sqlite_classes = ["Evil"]\n`), 1),
    ok("迁移 new_classes 拦", scanWrangler(`[[migrations]]\ntag = "v3"\nnew_classes = ["Hub", "Evil"]\n`), 1),
    ok("迁移改名成新类拦", scanWrangler(`[[migrations]]\ntag = "v3"\nrenamed_classes = [{ from = "HxoaWatcher", to = "Evil" }]\n`), 1),
    ok("迁移从别的脚本搬来新类拦", scanWrangler(`[[migrations]]\ntag = "v3"\ntransferred_classes = [{ from = "Hub", from_script = "old", to = "Evil" }]\n`), 1),
    ok("迁移删类放行", scanWrangler(`[[migrations]]\ntag = "v3"\ndeleted_classes = ["Old"]\n`), 0),
  ];
  const bad = cases.filter((c) => !c.pass);
  for (const c of cases) console.log(`${c.pass ? "ok" : "失败"} ${c.name}${c.pass ? "" : `: ${JSON.stringify(c.got)}`}`);
  return bad.length;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv[2] === "--self-test") process.exit(selfTest() ? 1 : 0);
  const files = execFileSync("git", ["ls-files", ...ROOTS], { encoding: "utf8" }).split("\n").filter(Boolean);
  const errors = run(files, (f) => readFileSync(f, "utf8"));
  for (const e of errors) console.error("失败: " + e);
  if (errors.length) process.exit(1);
  console.log(`check-do-bus 通过: 寻址 DO 与接 WS 只在 ${BUS}, DO 类与迁移只有 ${DO_CLASSES.join(", ")}, HxoaWatcher 守定时器约束`);
}
