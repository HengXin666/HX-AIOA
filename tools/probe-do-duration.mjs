#!/usr/bin/env node
// Hub DO 时长探针 (#1635): 本地 wrangler dev 起服务端 (入口 tools/probe-do-duration/entry.ts 给 Hub 入口与挂起计时, 不改 server/src),
// 按目标负载跑 N 分钟真实时间, 按 CF 规则 (有请求/事件在跑或有挂起的定时器/出网就计墙钟, 可休眠的空闲不计) 算并集, 外推到每小时 GB-s (128 MB)。
// 用法: node tools/probe-do-duration.mjs [--minutes 8] [--clients 25] [--drop-pct 5] [--drop-every-min 10] [--msg-every-s 10]
//         [--listeners 3] [--mention-every 6] [--think-s 3] [--warmup-s 15] [--out probe.json]
// 负载: clients 条 /stream 长连 (每 25 秒文本 ping, 自动应答不进 DO), 每 drop-every-min 分钟 drop-pct% 断开重连 (按速率均摊),
// 每 msg-every-s 秒一条群消息 (每 mention-every 条 @ 一个 Agent), listeners 个 Agent 用真 CLI 循环 `ctx listen --poll --timeout 100`
// (收到 @ 就 ctx send 回一句, 每轮之间想 think-s 秒)。ctx ask --wait 要真网关, 这里不跑 (输出里注明)。
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseArgs } from "node:util";

const { values: arg } = parseArgs({
  options: {
    minutes: { type: "string", default: "8" },
    clients: { type: "string", default: "25" },
    "drop-pct": { type: "string", default: "5" },
    "drop-every-min": { type: "string", default: "10" },
    "msg-every-s": { type: "string", default: "10" },
    listeners: { type: "string", default: "3" },
    "mention-every": { type: "string", default: "6" },
    "think-s": { type: "string", default: "3" },
    "warmup-s": { type: "string", default: "15" },
    out: { type: "string" },
  },
});
const P = Object.fromEntries(Object.entries(arg).filter(([k]) => k !== "out").map(([k, v]) => [k, Number(v)]));

const V1 = "/api/v1";
const RUN = Date.now().toString(36);
const PASS = "password-123";
const TAG = "@@DOPROBE ";
const GB_PER_DO = 0.125;
const HOUR_MS = 3_600_000;
const SLEEP_GAP_MS = 10_000; // 空闲这么久 CF 就让它休眠, 下次事件要重跑构造函数
const PING_MS = 25_000; // 与 Web HEARTBEAT_MS 一致
const LISTEN_TIMEOUT_S = "100"; // 云 Agent 提示词 cloud-user.md 的 --timeout 100
const ROOMS = 3;
const CLI = new URL("../cli/src/main.mjs", import.meta.url).pathname;
const SERVER_DIR = new URL("../server/", import.meta.url).pathname;
const ENTRY = new URL("./probe-do-duration/entry.ts", import.meta.url).pathname;
const PUBLIC = new URL("../server/public", import.meta.url).pathname;
const enc = encodeURIComponent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

async function freePort() {
  const s = createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

// ---- 服务端: 同 e2e-ctx 的起法, 只把 main 换成探针入口 (配置写在临时目录) ----
const recs = [];
async function boot() {
  const dir = mkdtempSync(join(tmpdir(), "aioa-do-probe-"));
  const toml = readFileSync(join(SERVER_DIR, "wrangler.toml"), "utf8").replace(/^main = .*$/m, `main = ${JSON.stringify(ENTRY)}`).replace(/^directory = .*$/m, `directory = ${JSON.stringify(PUBLIC)}`);
  writeFileSync(join(dir, "wrangler.toml"), toml);
  const port = await freePort();
  const code = `setup-${RUN}`;
  const args = ["wrangler", "dev", "-c", join(dir, "wrangler.toml"), "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", join(dir, "state")];
  for (const [k, v] of [["AUTH_TOKEN", `auth-${RUN}`], ["TOKEN_SECRET", `secret-${RUN}`], ["SETUP_CODE", code]]) args.push("--var", `${k}:${v}`);
  const child = spawn("pnpm", ["exec", ...args], { cwd: SERVER_DIR, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d;
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const l of lines) {
      const i = l.indexOf(TAG);
      if (i >= 0) recs.push(JSON.parse(l.slice(i + TAG.length)));
      else if (log.length < 200_000) log += `${l}\n`;
    }
  });
  child.stderr.on("data", (d) => log.length < 200_000 && (log += d));
  const server = `http://127.0.0.1:${port}`;
  const up = () => fetch(`${server}${V1}/setup`).then((r) => r.ok, () => false);
  const end = Date.now() + 180_000;
  while (Date.now() < end && child.exitCode === null && !(await up())) await sleep(500);
  const stop = () => {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // 已退出
    }
    rmSync(dir, { recursive: true, force: true });
  };
  process.on("exit", stop);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));
  if (!(await up())) {
    stop();
    console.error(`本地服务端没起来:\n${log}`);
    process.exit(1);
  }
  return { server, code, stop };
}

const local = await boot();
const SERVER = local.server;
async function api(method, path, auth, body) {
  const res = await fetch(SERVER + path, { method, headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} ${res.status} ${JSON.stringify(data)}`);
  return data;
}

// ---- 账号, 群, 成员, 外接令牌 ----
const setup = await api("POST", `${V1}/setup`, null, { code: local.code, name: `owner${RUN}`, password: PASS, display: "主人", device: { name: "probe", platform: "probe" } });
const O = setup.access;
const rooms = [];
for (let i = 0; i < ROOMS; i++) rooms.push((await api("POST", `${V1}/chats`, O, { title: `时长探针群 ${i + 1}` })).chat.channel);
const members = [];
for (const room of rooms.slice(0, 2)) {
  const inv = await api("POST", `${V1}/chats/${enc(room)}/invites`, O, { ttlHours: 1, maxUses: 1 });
  members.push({ room, token: (await api("POST", `${V1}/join`, null, { code: inv.code, name: `m${members.length}${RUN}`, password: PASS, display: `成员${members.length + 1}` })).access });
}

// ---- 长连: 前 4 条是成员的 (各 2 台), 其余是主人的设备 ----
const socks = [];
function openSock(i) {
  const m = members[Math.floor(i / 2)];
  const token = i < members.length * 2 ? m.token : O;
  const device = `${i % 3 ? "web" : "android"}-${i}-${RUN}`;
  const ws = new WebSocket(`${SERVER.replace(/^http/, "ws")}${V1}/stream?${new URLSearchParams({ token, device })}`);
  const s = { ws, owner: token === O, room: m && token !== O ? m.room : null, ping: setInterval(() => ws.readyState === 1 && ws.send("ping"), PING_MS) };
  ws.onclose = () => clearInterval(s.ping);
  socks[i] = s;
  return new Promise((r) => ((ws.onopen = r), (ws.onerror = r)));
}
await Promise.all(Array.from({ length: P.clients }, (_, i) => openSock(i)));

const agents = [];
for (let i = 0; i < P.listeners; i++) {
  const room = rooms[i % ROOMS];
  const r = await api("POST", `${V1}/ctx-grants`, O, { name: `并行Agent${i + 1}`, scope: { kind: "room", channel: room }, perms: ["read", "listen", "send"], product: "codex" });
  const home = mkdtempSync(join(tmpdir(), "hxaioa-do-probe-"));
  process.on("exit", () => rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HXAIOA_HOME: home, AIOA_CTX_SERVER: "", AIOA_CTX_TOKEN: "", HXAIOA_NO_SELF_UPDATE: "1" };
  await run("node", [CLI, "ctx", "login", SERVER, r.token], { env, timeout: 30_000 });
  agents.push({ id: `ctx:${r.grant.id}`, room, env, child: null, polls: 0, hits: 0 });
}

// ---- 负载 ----
let stopping = false;
const stats = { msgs: 0, mentions: 0, reconnects: 0 };
async function agentLoop(a) {
  while (!stopping) {
    const st = { out: "" };
    const code = await new Promise((res) => {
      const c = (a.child = spawn("node", [CLI, "ctx", "listen", "--poll", "--timeout", LISTEN_TIMEOUT_S], { env: a.env, stdio: ["ignore", "pipe", "ignore"] }));
      c.stdout.on("data", (d) => (st.out += d));
      c.on("exit", (n) => res(n));
    });
    a.polls += 1;
    if (stopping) break;
    if (code === 0) {
      a.hits += 1;
      const seq = /^cursor=(\d+)/m.exec(st.out)?.[1];
      await run("node", [CLI, "ctx", "send", a.room, "收到, 处理完了", ...(seq ? ["--reply", seq] : [])], { env: a.env, timeout: 30_000 }).catch(() => undefined);
    }
    await sleep(P["think-s"] * 1000);
  }
}
let n = 0;
function chat() {
  n += 1;
  const room = pick(rooms);
  const mention = n % P["mention-every"] === 0 ? agents.find((a) => a.room === room) : null;
  const from = pick(socks.filter((s) => s.ws.readyState === 1 && (mention || !s.room ? s.owner : true) && (s.owner || s.room === room)));
  if (!from) return;
  from.ws.send(JSON.stringify({ t: "send", cid: `p${n}-${RUN}`, body: { kind: "text", text: mention ? `@${mention.id} 看一下 ${n}` : `探针消息 ${n}` }, channel: room, ...(mention ? { mentions: [mention.id] } : {}) }));
  stats.msgs += 1;
  if (mention) stats.mentions += 1;
}
function reconnect() {
  const i = Math.floor(Math.random() * P.clients);
  socks[i].ws.close(1000);
  stats.reconnects += 1;
  void openSock(i);
}

const loops = agents.map(agentLoop);
await sleep(P["warmup-s"] * 1000);
const t0 = Date.now();
const m0 = performance.now();
const timers = [setInterval(chat, P["msg-every-s"] * 1000)];
const dropEvery = (P["drop-every-min"] * 60_000) / ((P.clients * P["drop-pct"]) / 100);
if (Number.isFinite(dropEvery) && dropEvery > 0) timers.push(setInterval(reconnect, dropEvery));
console.log(`负载开始: ${P.clients} 条长连, ${P.listeners} 个 listen --poll Agent, 每 ${P["msg-every-s"]} 秒一条消息, 每 ${Math.round(dropEvery / 1000)} 秒重连一条; 跑 ${P.minutes} 分钟`);
await sleep(P.minutes * 60_000);
const t1 = Date.now();
const clockStepMs = Math.round(t1 - t0 - (performance.now() - m0)); // 墙钟中途被校时会让区间失真, 只报不修
stopping = true;
timers.forEach(clearInterval);
agents.forEach((a) => a.child?.kill("SIGTERM"));
socks.forEach((s) => (clearInterval(s.ping), s.ws.close(1000)));
await Promise.race([Promise.all(loops), sleep(5000)]);
await sleep(1500);

// ---- 计费: 区间并集, 按类分摊 ----
function categoryOf(label) {
  if (label === "init") return "冷启动 init";
  if (label === "webSocketMessage") return "ws 消息";
  if (label === "webSocketClose" || label === "webSocketError") return "ws 关闭";
  if (label === "hxoaWatch") return "hxoa watch";
  if (label.startsWith("alarm")) return /cloud|ca[-:]|bridge|follow/i.test(label) ? "云 Agent 闹钟" : "闹钟 (其他)";
  const f = /^fetch (\S+) (\S+)( ws)?(?: wait=(\S+))?/.exec(label);
  if (!f) return "其他 RPC";
  const [, , path, ws, wait] = f;
  if (path.endsWith("/ctx/listen")) return ws ? "ctx listen WS" : wait === "0" ? "ctx 其他 HTTP" : "ctx listen 长轮询";
  if (path.includes("/ctx/dispatch")) return "ctx ask";
  if (path.endsWith("/stream") && ws) return "WS 握手 (客户端)";
  return path.includes("/ctx/") ? "ctx 其他 HTTP" : "其他 HTTP";
}

const open = new Map();
const spans = [];
for (const r of recs) {
  if (r.b !== undefined) open.set(r.b, r);
  else {
    const b = open.get(r.e);
    if (!b) continue;
    open.delete(r.e);
    spans.push({ kind: b.kind, label: r.label ?? b.label, s: b.t, e: r.t });
  }
}
for (const b of open.values()) spans.push({ kind: b.kind, label: b.label, s: b.t, e: Infinity });
const initMs = spans.filter((x) => x.label === "init").map((x) => x.e - x.s)[0] ?? 0;
const win = spans.map((x) => ({ ...x, raw: x.e - x.s, cat: categoryOf(x.label), s: Math.max(x.s, t0), e: Math.min(x.e, t1) })).filter((x) => x.e > x.s || (x.e === x.s && x.s > t0 && x.s < t1));
const scale = HOUR_MS / (t1 - t0);
const gbh = (ms) => +((ms / 1000) * scale * GB_PER_DO).toFixed(2);
const sech = (ms) => +((ms / 1000) * scale).toFixed(1);

function unionMs(list) {
  let total = 0;
  let cur = -Infinity;
  for (const x of [...list].sort((a, b) => a.s - b.s)) {
    if (x.e <= cur) continue;
    total += x.e - Math.max(x.s, cur);
    cur = x.e;
  }
  return total;
}
// 扫描线: 每段时间平摊给此刻在跑的各类, 各类之和 = 总并集; 顺带数空闲 >= 10 秒后的唤醒
const pts = win.flatMap((x) => [[x.s, 1, x.cat], [x.e, -1, x.cat]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const active = new Map();
const share = {};
let total = 0;
let last = t0;
let idleFrom = t0;
let wakes = 0;
for (const [t, d, cat] of pts) {
  const cats = [...active.keys()];
  if (cats.length) {
    total += t - last;
    for (const c of cats) share[c] = (share[c] ?? 0) + (t - last) / cats.length;
  }
  last = t;
  if (d > 0) {
    if (!active.size && t - idleFrom >= SLEEP_GAP_MS) wakes += 1;
    active.set(cat, (active.get(cat) ?? 0) + 1);
  } else {
    const k = active.get(cat) - 1;
    if (k) active.set(cat, k);
    else active.delete(cat);
    if (!active.size) idleFrom = t;
  }
}

const cats = [...new Set(win.map((x) => x.cat))];
const rows = cats.map((cat) => {
  const mine = win.filter((x) => x.cat === cat);
  const ev = mine.filter((x) => x.kind === "event");
  const durs = ev.map((x) => x.raw).filter(Number.isFinite);
  return {
    category: cat,
    events: ev.length,
    holds: Object.fromEntries(["timeout", "interval", "fetch"].map((k) => [k, mine.filter((x) => x.kind === k).length]).filter(([, v]) => v)),
    avgEventMs: durs.length ? Math.round(durs.reduce((a, b) => a + b, 0) / durs.length) : 0,
    shareSecPerHour: sech(share[cat] ?? 0),
    shareGbsPerHour: gbh(share[cat] ?? 0),
    aloneGbsPerHour: gbh(unionMs(mine)),
  };
}).sort((a, b) => b.shareGbsPerHour - a.shareGbsPerHour);
const holdRows = ["timeout", "interval", "fetch"].map((k) => ({ type: k, count: win.filter((x) => x.kind === k).length, aloneGbsPerHour: gbh(unionMs(win.filter((x) => x.kind === k))) }));
const coldMs = wakes * initMs;

const result = {
  params: P,
  method: `真实时间跑 ${P.minutes} 分钟 (热身 ${P["warmup-s"]} 秒不计), 窗口内 Hub 事件区间与挂起区间 (Hub 入口里发起的 setTimeout/setInterval 到触发或清掉, 出网 fetch 到返回) 求并集为计费墙钟, 乘 ${scale.toFixed(2)} 外推到 1 小时, GB-s = 秒 × 0.125; 分类按扫描线平摊 (同一时刻多类在跑各分一份, 合计 = 总量), alone = 只看这一类的并集; 冷唤醒 = 空闲 >= 10 秒后的唤醒次数 × 本次实测 init 毫秒 (本地 workerd 不真休眠, 这项是模型, 不计入 total)`,
  window: { start: new Date(t0).toISOString(), end: new Date(t1).toISOString(), seconds: (t1 - t0) / 1000, clockStepMs },
  total: { billedSecPerHour: sech(total), gbsPerHour: gbh(total), gbsPerDay: +(gbh(total) * 24).toFixed(0), dutyPct: +((100 * total) / (t1 - t0)).toFixed(1), redLineGbsPerHour: 54 },
  coldWakeModel: { wakesPerHour: +(wakes * scale).toFixed(1), initMs, gbsPerHour: gbh(coldMs) },
  categories: rows,
  holds: holdRows,
  load: { ...stats, listenPolls: agents.reduce((a, x) => a + x.polls, 0), triggersDelivered: agents.reduce((a, x) => a + x.hits, 0), hubRecords: recs.length },
  skipped: ["ctx ask --wait: 要颁发人有真云 Agent 网关 (dispatch 先打网关), 本地没有, 未跑", "云 Agent 桥接 / 跟进闹钟: 同样要网关回合, 未产生", "hxoa watch: 轮询已在独立 DO HxoaWatcher (#1080), 没有 hxoad 时不唤醒 Hub, 未产生"],
};

const pad = (s, w) => String(s) + " ".repeat(Math.max(0, w - [...String(s)].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 2 : 1), 0)));
const lines = [
  `Hub DO 时长 (窗口 ${result.window.seconds} 秒, 外推 x${scale.toFixed(2)} 到每小时)`,
  `合计: ${result.total.billedSecPerHour} 秒/h 清醒 = ${result.total.gbsPerHour} GB-s/h (${result.total.gbsPerDay} GB-s/天, 占空比 ${result.total.dutyPct}%, 红线 54 GB-s/h)`,
  "",
  `${pad("分类", 22)}${pad("事件", 8)}${pad("均耗ms", 9)}${pad("秒/h", 9)}${pad("GB-s/h", 9)}${pad("单独GB-s/h", 12)}挂起`,
  ...rows.map((r) => `${pad(r.category, 22)}${pad(r.events, 8)}${pad(r.avgEventMs, 9)}${pad(r.shareSecPerHour, 9)}${pad(r.shareGbsPerHour, 9)}${pad(r.aloneGbsPerHour, 12)}${JSON.stringify(r.holds)}`),
  "",
  `挂起单独并集: ${holdRows.map((h) => `${h.type} ${h.count} 个 ${h.aloneGbsPerHour} GB-s/h`).join("; ")}`,
  `冷唤醒模型 (不计入合计): ${result.coldWakeModel.wakesPerHour} 次/h × init ${initMs} ms = ${result.coldWakeModel.gbsPerHour} GB-s/h`,
  `负载: 消息 ${stats.msgs} (其中 @ ${stats.mentions}), 重连 ${stats.reconnects}, listen 调用 ${result.load.listenPolls}, 触发送达 ${result.load.triggersDelivered}`,
  ...result.skipped.map((s) => `未跑: ${s}`),
  ...(Math.abs(clockStepMs) > 1000 ? [`警告: 跑的过程中系统时钟跳了 ${clockStepMs} ms, 结果不可信, 重跑`] : []),
];
console.log(lines.join("\n"));
if (arg.out) writeFileSync(arg.out, `${JSON.stringify(result, null, 2)}\n`);
local.stop();
process.exit(0);
