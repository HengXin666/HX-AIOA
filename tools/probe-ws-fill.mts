// 满载探针 (#1653): hxaioa workspaces 的 fill 在 Hub (DO) 里挂多久。进程内起 Hub 路由 + 两台假 hxoad,
// 一台离线 (像线上 hx-arch: 连上去不回, 等到 AbortSignal 超时), N 个 Agent 各自的外接令牌在离线那台留有旧连接令牌,
// 并行按间隔跑 hxaioa workspaces (经 Worker 代取 /state 的两拍)。记 Hub 有请求挂着的墙钟并集, 按 128 MB 折算 GB-s/h。
// 跑法: pnpm -C server exec tsx ../tools/probe-ws-fill.mts [--agents 12] [--every 60] [--minutes 2] [--json out.json]
import { PATH_CTX_WORKSPACES } from "@hx-aioa/protocol";
import { handleCtx } from "../server/src/ctx/route";
import { workspacesViaWorker } from "../server/src/ctx/workspaces";
import { BASE as HUB } from "../server/test/chat-core";
import { BINDS, LOCAL, SPACES, setup } from "../server/test/hxoa-logical-setup";

const arg = (k: string, d: number) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
const AGENTS = arg("agents", 12);
const EVERY_S = arg("every", 60);
const MINUTES = arg("minutes", 2);
const out = process.argv.includes("--json") ? process.argv[process.argv.indexOf("--json") + 1] : "";
const GB = 0.125;

const t = await setup(SPACES, BINDS);
const grants = [];
for (let i = 0; i < AGENTS; i++) {
  const g = await t.issue();
  t.directAll(g.grant.id);
  grants.push(g);
}
// 先在两台都在线时各列一次: 每把外接令牌在本机 (稍后离线) 留下连接令牌, 和线上 hx-arch 离线前颁过的一样
const plain = { fetch: (req: Request) => handleCtx(t.core, req, new URL(req.url)) };
const list = (hub: { fetch: (r: Request) => Promise<Response> }, token: string) => {
  const req = new Request(HUB + PATH_CTX_WORKSPACES, { headers: { Authorization: `Bearer ${token}` } });
  return workspacesViaWorker(hub, req, new URL(req.url), new Headers(req.headers), t.net).then((r) => r!.json());
};
for (const g of grants) await list(plain, g.token);

// 离线那台: 连接挂着不回, 直到调用方的超时信号 (线上 Worker 读 /state 6 秒, Hub 写请求 20 秒)
const realNet = t.net;
const hang = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (new URL(String(input)).origin !== LOCAL) return realNet(input, init);
  const sig = init?.signal;
  return new Promise<Response>((_, no) => {
    if (!sig) return;
    sig.addEventListener("abort", () => no(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })));
  });
}) as typeof fetch;
(t.f as { down: Set<string> }).down.clear();
Object.assign(t, { net: hang });
(t.hub as unknown as { net: typeof fetch }).net = hang;
(t.hub as unknown as { accts: Map<string, unknown> }).accts.clear();

let pending = 0;
let busyFrom = 0;
let busyMs = 0;
let calls = 0;
const per: number[] = [];
const hub = {
  fetch: async (req: Request) => {
    const t0 = performance.now();
    if (pending++ === 0) busyFrom = t0;
    try {
      return await handleCtx(t.core, req, new URL(req.url));
    } finally {
      const t1 = performance.now();
      per.push(t1 - t0);
      if (--pending === 0) busyMs += t1 - busyFrom;
    }
  },
};
const listHang = (token: string) => {
  const req = new Request(HUB + PATH_CTX_WORKSPACES, { headers: { Authorization: `Bearer ${token}` } });
  return workspacesViaWorker(hub, req, new URL(req.url), new Headers(req.headers), hang).then((r) => r!.json());
};

// AbortSignal.timeout 的定时器不占事件循环: 全都在等它时进程会提前退出, 挂一个空心跳撑住
const keep = setInterval(() => {}, 1000);
const start = performance.now();
const end = start + MINUTES * 60_000;
await Promise.all(
  grants.map(async (g, i) => {
    await new Promise((r) => setTimeout(r, (i * EVERY_S * 1000) / AGENTS));
    while (performance.now() < end) {
      const c0 = performance.now();
      const body = (await listHang(g.token)) as { workspaces?: { login?: string }[] };
      calls++;
      if (!body.workspaces?.some((w) => w.login)) throw new Error("没有登录了, 可见行为变了");
      await new Promise((r) => setTimeout(r, Math.max(0, EVERY_S * 1000 - (performance.now() - c0))));
    }
  }),
);
if (pending === 0 && busyFrom > 0 && busyMs === 0) busyMs = 0;
clearInterval(keep);
const wall = performance.now() - start;
const duty = busyMs / wall;
per.sort((a, b) => a - b);
const res = {
  agents: AGENTS,
  everyS: EVERY_S,
  minutes: +(wall / 60_000).toFixed(2),
  calls,
  hubRequests: per.length,
  hubMaxMs: Math.round(per[per.length - 1] ?? 0),
  hubP50Ms: Math.round(per[Math.floor(per.length / 2)] ?? 0),
  dutyPct: +(duty * 100).toFixed(2),
  gbsPerHour: +(duty * 3600 * GB).toFixed(2),
};
console.log(JSON.stringify(res));
if (out) (await import("node:fs")).writeFileSync(out, JSON.stringify(res, null, 2));
process.exit(0);
