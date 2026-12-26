#!/usr/bin/env node
// 结构变更只在 Hub init 执行一次 (#1828, 承 #1751): 本地起 wrangler dev (真 Hub 代码, 真 workerd), 建主人, 群, 消息, 议题, 外接令牌,
// 再重启几次服务端 (每次都是 Hub 冷唤醒), 冷启动后打全部 GET 路由, 外接令牌的 ctx 读路由, 插件槽与几条写路由, 最后读本地计量:
// 每条 CREATE / ALTER / DROP 全程只进库 1 次, 且都记在 init 入口下, 请求入口下 0 条; 不是就退出 1。
// 另有一段 workerd 微基准 (#1788 的发送记录查询): 建 ctx_bridge_gat 的代价, 重跑同一条的代价, 查询改前改后的读行。
// 用法: node tools/e2e-init-ddl.mjs [--wakes 3] [--rows 2124] [--json 结果.json]   数据放临时目录, 跑完删掉
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const V1 = "/api/v1";
const SERVER_DIR = new URL("../server/", import.meta.url).pathname;
const RUN = Date.now().toString(36);
const PASS = "password-123";
const GET = "GET";
const POST = "POST";
const INIT = "init";
// 单个请求最多等这么久: 长轮询类路由 (listen, next) 不等它返回, 只要它进过 Hub
const REQ_MS = 6000;
const BOOT_MS = 120_000;
const DDL = /^\s*(CREATE|ALTER|DROP)\b/i;
const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : d;
};
const WAKES = Number(arg("--wakes", "3"));
const ROWS = Number(arg("--rows", "2124"));
const OUT = arg("--json", "");
const enc = encodeURIComponent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 一, workerd 微基准: 与 server/src/ctx/store-schema.ts, store.ts 同一组语句 ----
const BRIDGE_T = "CREATE TABLE IF NOT EXISTS ctx_bridge (gid TEXT NOT NULL, seq INTEGER NOT NULL, room TEXT NOT NULL, gateway TEXT NOT NULL, mid TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, turn TEXT NOT NULL DEFAULT '', live TEXT NOT NULL DEFAULT '', PRIMARY KEY (gid, seq)) WITHOUT ROWID";
const MID2 = "CREATE INDEX IF NOT EXISTS ctx_bridge_mid2 ON ctx_bridge (gateway, mid) WHERE mid != ''";
const GAT = "CREATE INDEX IF NOT EXISTS ctx_bridge_gat ON ctx_bridge (gateway, at) WHERE mid != ''";
const RUNS = (ix) => `SELECT * FROM ctx_bridge INDEXED BY ${ix} WHERE gateway = ? AND mid != '' AND at >= ? ORDER BY at DESC LIMIT ?`;
const BENCH_DO = `export class D { constructor(s) { this.sql = s.storage.sql; }
  async fetch(req) { const out = []; for (const [q, b] of await req.json()) { const c = this.sql.exec(q, ...b); const n = c.toArray().length; out.push({ n, r: c.rowsRead, w: c.rowsWritten }); } return Response.json(out); } }
export default { fetch: (req, env) => env.D.get(env.D.idFromName("a")).fetch(req) };`;

async function bench() {
  const { Miniflare } = await import(createRequire(join(SERVER_DIR, "package.json")).resolve("miniflare"));
  const mf = new Miniflare({ modules: true, script: BENCH_DO, durableObjects: { D: { className: "D", useSQLite: true } }, compatibilityDate: "2025-04-01" });
  const run = async (batch) => (await (await mf.dispatchFetch("http://x/", { method: POST, body: JSON.stringify(batch) })).json());
  const now = 1_800_000_000_000;
  const since = now - 7 * 86_400_000;
  await run([[BRIDGE_T, []], [MID2, []]]);
  // 同一网关一周 ROWS 条有 mid 的转发, 别的网关同样多 (每十条一条占坑, mid 为空)
  const rows = [];
  for (let i = 0; i < ROWS; i++) rows.push([`g${i % 7}`, i, "r1", "gw0", `m${i}`, "replied", "", now - i * 60_000]);
  for (let i = 0; i < ROWS; i++) rows.push([`h${i % 7}`, i, "r2", `gw${1 + (i % 3)}`, i % 10 ? `n${i}` : "", "replied", "", now - i * 60_000]);
  for (let i = 0; i < rows.length; i += 200) await run(rows.slice(i, i + 200).map((b) => ["INSERT INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", b]));
  const [old] = await run([[RUNS("ctx_bridge_mid2"), ["gw0", since, 50]]]);
  const [build] = await run([[GAT, []]]);
  const [again] = await run([[GAT, []]]);
  const [neu] = await run([[RUNS("ctx_bridge_gat"), ["gw0", since, 50]]]);
  await mf.dispose();
  return { table: rows.length, old, build, again, neu };
}

// ---- 二, 真 Hub: 冷唤醒全路由扫描 ----
async function freePort() {
  const s = createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

/** 起一次 wrangler dev (同一份持久化目录), 等到能答请求; 返回 { url, stop, log }。 */
async function boot(state, port, code) {
  const args = ["exec", "wrangler", "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", state];
  for (const [k, v] of [["AUTH_TOKEN", `auth-${RUN}`], ["TOKEN_SECRET", `secret-${RUN}`], ["SETUP_CODE", code]]) args.push("--var", `${k}:${v}`);
  const child = spawn("pnpm", args, { cwd: SERVER_DIR, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const h = { log: "", url: `http://127.0.0.1:${port}` };
  child.stdout.on("data", (d) => (h.log += d));
  child.stderr.on("data", (d) => (h.log += d));
  h.stop = async () => {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
    await new Promise((r) => (child.exitCode !== null ? r() : child.once("exit", r)));
  };
  // 只探静态资源, 不进 Hub: 冷唤醒留给第一条真请求
  for (const end = Date.now() + BOOT_MS; Date.now() < end; await sleep(500)) {
    try {
      if ((await fetch(`${h.url}/favicon.ico`)).status) return h;
    } catch {}
  }
  await h.stop();
  throw new Error(`本地服务端没起来:\n${h.log}`);
}

async function api(base, method, path, auth, body) {
  try {
    const res = await fetch(base + path, { method, signal: AbortSignal.timeout(REQ_MS), headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => null) };
  } catch {
    return { status: 0, data: null };
  }
}

/** 服务端的 GET 路由表与插件槽 (从源码取, 新加的路由自动覆盖)。 */
function routeList() {
  const js = `const { ROUTES } = await import("./src/api.ts"); const { CTX_ROUTE_OPS } = await import("./src/ctx/route.ts"); const { SLOT_IDS } = await import("@hx-aioa/protocol");
console.log(JSON.stringify({ owner: ROUTES.filter((r) => r.method === "GET").map((r) => r.path), ctx: CTX_ROUTE_OPS.filter((r) => r.method === "GET").map((r) => r.path), slots: SLOT_IDS }));`;
  return JSON.parse(execFileSync("node", ["--import", "tsx", "--input-type=module", "-e", js], { cwd: SERVER_DIR, encoding: "utf8" }).trim().split("\n").pop());
}

async function seed(base, code) {
  let r = await api(base, POST, `${V1}/setup`, null, { code, name: `owner${RUN}`, password: PASS, display: "主人", device: { name: "e2e", platform: "e2e" } });
  if (r.status !== 200) throw new Error(`初始化主人失败 ${r.status}`);
  const s = { O: r.data.access };
  s.room = (await api(base, POST, `${V1}/chats`, s.O, { title: "结构变更扫描" })).data.chat.channel;
  s.key = (await api(base, POST, `${V1}/chats/${enc(s.room)}/agents`, s.O, { name: "群助手", reads: [s.room] })).data?.key;
  for (let i = 0; i < 20; i++) await api(base, POST, "/api/send", s.key, { channel: s.room, body: { kind: "text", text: `消息 ${i}` } });
  r = await api(base, POST, `${V1}/ctx-grants`, s.O, { name: "Codex", scope: { kind: "room", channel: s.room }, perms: ["read", "listen", "send"], product: "codex" });
  s.T = r.data?.token;
  if (!s.T) throw new Error(`颁发外接令牌失败 ${r.status}`);
  r = await api(base, POST, `${V1}/ctx/topics`, s.T, { room: s.room, title: "扫描议题", goal: "核结构变更" });
  s.topic = r.data?.topic?.id ?? r.data?.id ?? 1;
  return s;
}

const fill = (s) => (p) =>
  p.replace("{channel}", enc(s.room)).replace(/\{(seq|n)\}/g, "3").replace("{plugin}", "hengxin666.todo").replace("{coll}", "items").replace("{slot}", "overview.card").replace(/\{\w+\}/g, "x").replace(/:(\w+)/g, "x");

async function sweep(base, s, routes) {
  const f = fill(s);
  const owner = [...routes.owner.map(f), ...routes.slots.map((x) => `${V1}/plugin-slot/${enc(x)}`), `${V1}/cloud-agent/gateways`, `${V1}/cloud-agent/gateways/x/runs`];
  const ctx = routes.ctx.filter((p) => !/listen/.test(p)).map((p) => `${f(p)}${p.includes("?") ? "&" : "?"}room=${enc(s.room)}`);
  const codes = {};
  const hit = async (auth, method, path, body) => {
    const r = await api(base, method, path, auth, body);
    codes[r.status] = (codes[r.status] ?? 0) + 1;
  };
  for (const p of owner) await hit(s.O, GET, p);
  for (const p of ctx) await hit(s.T, GET, p);
  await hit(s.T, POST, `${V1}/ctx/send`, { room: s.room, text: "扫描消息" });
  await hit(s.T, POST, `${V1}/ctx/topics`, { room: s.room, title: `扫描议题 ${Date.now()}` });
  await hit(s.key, POST, "/api/send", { channel: s.room, body: { kind: "text", text: "扫描" } });
  return { n: owner.length + ctx.length + 3, codes };
}

async function hub() {
  const dir = mkdtempSync(join(tmpdir(), "aioa-init-ddl-"));
  const state = join(dir, "state");
  const code = `setup-${RUN}`;
  const port = await freePort();
  const routes = routeList();
  const wakes = [];
  let s = null;
  let report = null;
  try {
    for (let w = 0; w <= WAKES; w++) {
      const h = await boot(state, port, code);
      try {
        if (!s) s = await seed(h.url, code);
        const sw = await sweep(h.url, s, routes);
        wakes.push({ wake: w, requests: sw.n, codes: sw.codes, late: (h.log.match(/请求里执行了结构变更/g) ?? []).length });
        if (w === WAKES) report = (await api(h.url, GET, `${V1}/ctx/cf`, s.T)).data;
      } finally {
        await h.stop();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { routes: routes.owner.length + routes.ctx.length + routes.slots.length, wakes, report };
}

function judge(h) {
  const rows = h.report?.sql?.rows ?? [];
  const ddl = rows.filter((x) => DDL.test(x.stmt));
  const late = ddl.filter((x) => x.entry !== INIT);
  const again = ddl.filter((x) => x.n > 1);
  const init = rows.filter((x) => x.entry === INIT);
  const sum = (xs, k) => xs.reduce((a, x) => a + x[k], 0);
  return { wakes: h.report?.sql?.wakes ?? 0, ddl: ddl.length, ddlRuns: sum(ddl, "n"), ddlR: sum(ddl, "r"), ddlW: sum(ddl, "w"), late, again, initR: sum(init, "r"), initW: sum(init, "w") };
}

const b = await bench();
console.log(`workerd 微基准 (ctx_bridge ${b.table} 行, 同一网关有 mid 的 ${ROWS} 条, 取最近一周前 50 条):`);
console.log(`  发送记录查询 改前 INDEXED BY ctx_bridge_mid2: 读 ${b.old.r} 行, 返回 ${b.old.n}`);
console.log(`  发送记录查询 改后 INDEXED BY ctx_bridge_gat:  读 ${b.neu.r} 行, 返回 ${b.neu.n}`);
console.log(`  首次建 ctx_bridge_gat: 读 ${b.build.r} 写 ${b.build.w}; 索引已在时重跑同一条: 读 ${b.again.r} 写 ${b.again.w}`);
const h = await hub();
const j = judge(h);
console.log(`真 Hub (wrangler dev --local): 路由 ${h.routes} 条, 冷启动 ${h.wakes.length} 轮, 计量唤醒 ${j.wakes} 次`);
for (const w of h.wakes) console.log(`  第 ${w.wake} 轮 请求 ${w.requests} 个 状态码 ${JSON.stringify(w.codes)} 守门日志 (请求里的结构变更) ${w.late} 条`);
console.log(`  结构变更语句 ${j.ddl} 条, 共进库 ${j.ddlRuns} 次 (读 ${j.ddlR} 写 ${j.ddlW}); init 入口合计 读 ${j.initR} 写 ${j.initW}`);
console.log(`  请求入口下的结构变更 ${j.late.length} 条, 进库不止一次的 ${j.again.length} 条`);
for (const x of [...j.late, ...j.again]) console.log(`    ${x.n} 次 ${x.entry} | ${x.stmt.slice(0, 120)}`);
if (OUT) writeFileSync(OUT, JSON.stringify({ bench: b, hub: { routes: h.routes, wakes: h.wakes }, judge: j }, null, 2));
const bad = !j.ddl || j.late.length || j.again.length || h.wakes.some((w) => w.late) || b.again.r || b.again.w || b.neu.r > b.neu.n;
console.log(bad ? "失败" : "通过: 结构变更只在 init 进库一次, 请求里 0 条");
process.exit(bad ? 1 : 0);
