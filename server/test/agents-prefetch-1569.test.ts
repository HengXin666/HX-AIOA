import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxAgents, CtxGrant } from "@hx-aioa/protocol";
import { gwReplay, withGwHits } from "../src/cloud-agent/gw-prefetch";
import { CloudAgentService } from "../src/cloud-agent/service";
import { GwNextCache, HEADER_GW_NEXT, type NextEdge } from "../src/ctx/agents-next";
import { GwLateStore, agents, agentsFill, agentsRoute, agentsViaWorker, HEADER_GW_FILL, HEADER_GW_PLAN } from "../src/ctx/agents-route";
import { QUOTA_PENDING, QUOTA_WAIT_MS } from "../src/ctx/dispatch";
import { ApiFail } from "../src/http";
import { memSql } from "./sql";

// #1569: 人员池的网关 GET 由 Worker 代取, Hub (DO) 只做两拍毫秒级处理; 回包与 Hub 自取逐字段相同
const env = { TOKEN_SECRET: "s3cret" } as never;
const UID = "u_in";
const LAG = 120;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const WS = {
  groups: [{ id: "g1", name: "工作" }],
  bots: [{ id: "bot1", name: "助理", groupId: "g1", activeAccountId: "a1", activityBusy: true, activityText: "正在搜索" }, { id: "bot2", name: "写手", groupId: "g1", activeAccountId: "a2" }],
  accounts: { a1: { id: "a1", handle: "me@x.com", platform: "hark" }, a2: { id: "a2", handle: "two@x.com" } },
};

// 网关: 每个请求慢 LAG 毫秒; timeout 打开时 /workspace 超时
function gateway() {
  const calls: string[] = [];
  const mode = { timeout: false, quotaLag: 0, quotaDown: false, quotaTimeout: false };
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    await sleep(path === "/quota" && mode.quotaLag ? mode.quotaLag : LAG);
    if (path === "/workspace" && mode.timeout) throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    if (path === "/quota" && mode.quotaDown) throw new Error("连不上");
    if (path === "/quota" && mode.quotaTimeout) throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    if (path === "/health") return Response.json({ ok: true });
    if (path === "/workspace") return Response.json({ ok: true, workspace: WS });
    if (path === "/quota") return Response.json({ ok: true, quotas: [{ accountId: "a1", quota: { dailyUsed: 40, dailyLimit: 100 } }, { accountId: "a2", quota: { dailyUsed: 0, dailyLimit: 100 } }] });
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  }) as typeof globalThis.fetch;
  return { calls, mode, fetch };
}

// Hub 一侧: 服务出网经 gwReplay (同插件里的包法), hub.fetch 按 Worker 加的头走 GET / POST 路由, 记下 Hub 里花的墙钟
async function setup() {
  const hubNet = gateway();
  const workerNet = gateway();
  const svc = new CloudAgentService(env, memSql(), "t_gateway", gwReplay(hubNet.fetch), "t_sent", "t_delivery", UID);
  const gw = (await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1)).id;
  hubNet.calls.length = 0;
  const core = { l2a: { on: () => true, get: () => ({ of: () => svc }), aspects: () => [] } } as never;
  const grant: CtxGrant = { id: "ctx_1", name: "调度", uid: UID, kind: "local", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
  const ctxOf = (req: Request) => ({ core, grant, url: new URL(req.url), params: [], req }) as never;
  const hubMs = { total: 0, hits: 0 };
  const hub = {
    fetch: async (req: Request) => {
      const t0 = performance.now();
      hubMs.hits++;
      try {
        return await (req.method === "POST" ? agentsFill(ctxOf(req)) : agentsRoute(ctxOf(req)));
      } finally {
        hubMs.total += performance.now() - t0;
      }
    },
  };
  const bg: Array<Promise<unknown>> = [];
  const cache = new GwNextCache();
  const late = new GwLateStore();
  const viaWorker = async (q: string, c = cache, edge: NextEdge | null = null) => {
    const req = new Request(`https://aioa.example.com/api/v1/ctx/agents${q}`, { headers: { Authorization: "Bearer x" } });
    return (await agentsViaWorker(hub, req, new URL(req.url), new Headers(req.headers), (p) => void bg.push(p), workerNet.fetch, c, late, edge))!;
  };
  const direct = async (q: string) => {
    const t0 = performance.now();
    const r = await agents(ctxOf(new Request(`https://aioa.example.com/api/v1/ctx/agents${q}`)));
    return { r, ms: performance.now() - t0 };
  };
  // 接入 id 每次随机, 比回包时换成同一个
  const norm = (x: CtxAgents) => JSON.parse(JSON.stringify(x).replaceAll(gw, "GW")) as CtxAgents;
  return { hubNet, workerNet, svc, hubMs, viaWorker, direct, norm, bg, cache };
}

const body = async (r: Response) => (await r.json()) as CtxAgents;

test("#1569 代取: Hub 对网关 0 次请求, 两拍; 回包与 Hub 自取逐字段相同, Hub 墙钟降到两成以内", async () => {
  const a = await setup();
  const viaQ = await a.viaWorker("?quota=1");
  assert.equal(viaQ.status, 200);
  assert.deepEqual(a.hubNet.calls, [], "Hub 不再自己打网关");
  assert.deepEqual(a.workerNet.calls.sort(), ["GET /quota", "GET /workspace"], "Worker 并行取工作区与额度");
  assert.equal(a.hubMs.hits, 2, "Hub 收两拍: plan 与 fill");
  const workerShape = a.norm(await body(viaQ));
  const hubMsVia = a.hubMs.total;

  const b = await setup();
  const d = await b.direct("?quota=1");
  assert.deepEqual(workerShape, b.norm(await body(d.r)), "与 Hub 自取的回包一致");
  assert.deepEqual(b.hubNet.calls.sort(), ["GET /quota", "GET /workspace"], "改前: Hub 自己串行等网关");
  console.log(`#1569 Hub 墙钟 (网关每次 ${LAG} ms): 自取 ${d.ms.toFixed(1)} ms, 代取两拍合计 ${hubMsVia.toFixed(1)} ms`);
  assert.ok(hubMsVia <= d.ms * 0.2, `代取 ${hubMsVia.toFixed(1)} ms 应 ≤ 自取 ${d.ms.toFixed(1)} ms 的 20%`);
});

test("#1569 额度缓存还新鲜时清单不再带 /quota; 不带额度的查询只取工作区", async () => {
  const a = await setup();
  await a.viaWorker("?quota=1");
  a.workerNet.calls.length = 0;
  await a.viaWorker("?quota=1");
  assert.deepEqual(a.workerNet.calls, ["GET /workspace"]);
  a.workerNet.calls.length = 0;
  await a.viaWorker("");
  assert.deepEqual([a.workerNet.calls, a.hubNet.calls], [["GET /workspace"], []]);
});

test("#1569 网关超时: 代取路径的报错与 Hub 自取一字不差", async () => {
  const a = await setup();
  a.workerNet.mode.timeout = true;
  const via = a.norm(await body(await a.viaWorker("")));
  const b = await setup();
  b.hubNet.mode.timeout = true;
  const own = b.norm(await body((await b.direct("")).r));
  assert.ok(own.errors?.length, "自取时有报错");
  assert.deepEqual(via, own);
  assert.deepEqual(a.hubNet.calls, []);
});

test("#1569 外部直接 POST 或不带 fill 头: 当路径不存在; plan 头只回清单不回人员池", async () => {
  const a = await setup();
  const ctx = (req: Request) => ({ core: { l2a: { on: () => true, get: () => ({ of: () => a.svc }), aspects: () => [] } }, grant: { uid: UID, perms: ["dispatch"] }, url: new URL(req.url), params: [], req }) as never;
  const post = new Request("https://aioa.example.com/api/v1/ctx/agents", { method: "POST", body: JSON.stringify({ hits: [] }) });
  await assert.rejects(agentsFill(ctx(post)), (e: unknown) => e instanceof ApiFail && e.status === 404);
  const plan = await agentsRoute(ctx(new Request("https://aioa.example.com/api/v1/ctx/agents", { headers: { [HEADER_GW_PLAN]: "1" } })));
  assert.equal(plan.headers.get(HEADER_GW_PLAN), "1");
  assert.deepEqual(Object.keys(await plan.json()), ["fetch"]);
  const fill = new Request("https://aioa.example.com/api/v1/ctx/agents", { method: "POST", headers: { [HEADER_GW_FILL]: "1" }, body: JSON.stringify({ hits: [] }) });
  assert.equal((await body(await agentsFill(ctx(fill)))).agents.length, 2, "没代取到的照常自己取");
});

test("#1569 作用域里有写请求后代取作废: 改完再读走网关现取", async () => {
  const g = gateway();
  const net = gwReplay(g.fetch);
  const url = "https://gw.example.com/api/v1/workspace";
  await withGwHits([{ url, status: 200, text: "{\"ok\":true}" }], async () => {
    assert.equal(await (await net(url)).text(), "{\"ok\":true}");
    await net("https://gw.example.com/api/v1/workspace/metadata", { method: "POST" });
    await net(url);
  });
  assert.deepEqual(g.calls, ["POST /workspace/metadata", "GET /workspace"]);
});

test("#1569 网关 /quota 慢过 8 秒: 列表照旧先标 额度还在取, Hub 不等也不再取; Worker 后台取完送回, 下次直接带额度", { timeout: 30_000 }, async () => {
  const a = await setup();
  a.workerNet.mode.quotaLag = QUOTA_WAIT_MS + 300;
  const first = await body(await a.viaWorker("?quota=1"));
  assert.ok(first.errors?.some((e) => e.error === QUOTA_PENDING), "先回列表, 标额度还在取");
  assert.deepEqual(a.hubNet.calls, [], "Hub 不自己取额度");
  const hubFirst = a.hubMs.total;
  assert.ok(hubFirst < 200, `Hub 两拍 ${hubFirst.toFixed(1)} ms, 不含 8 秒等待`);
  await Promise.all(a.bg);
  const second = await body(await a.viaWorker("?quota=1"));
  assert.equal(second.errors, undefined);
  assert.equal(second.agents.find((x) => x.agentId === "bot1")?.quotaLeft, 60);
  assert.deepEqual([a.workerNet.calls.filter((c) => c === "GET /quota").length, a.hubNet.calls], [1, []], "额度只取一次, 都在 Worker");
});

test("#1569 Worker 后台取额度失败: 不重放它的错, Hub 照原路现取; 近期清单不再带 /quota", { timeout: 30_000 }, async () => {
  const a = await setup();
  Object.assign(a.workerNet.mode, { quotaLag: QUOTA_WAIT_MS + 300, quotaDown: true });
  const first = await body(await a.viaWorker("?quota=1"));
  assert.ok(first.errors?.some((e) => e.error === QUOTA_PENDING));
  await Promise.all(a.bg);
  await sleep(LAG * 2);
  assert.deepEqual(a.hubNet.calls, [], "#23241: 失败结果存在 Worker, 并进下一次调用才交回");
  await a.viaWorker("?quota=1");
  await sleep(LAG * 2);
  assert.deepEqual(a.hubNet.calls, ["GET /quota"], "下一次交回后 Hub 照原路自己取, 不重放 Worker 的错");
  const third = await body(await a.viaWorker("?quota=1"));
  assert.equal(third.errors, undefined, "额度照常, 没有把 Worker 的错带出来");
  assert.equal(third.agents.find((x) => x.agentId === "bot1")?.quotaLeft, 60);
});

test("#1611 记着清单就一拍: 第二次起 Hub 只收一次, 不打网关; 回包与 Hub 自取一致; 清单头不给调用方", async () => {
  const a = await setup();
  const first = await a.viaWorker("?quota=1");
  assert.equal(first.headers.get(HEADER_GW_NEXT), null, "下一次清单只在 Worker 与 Hub 之间");
  assert.equal(a.hubMs.hits, 2, "第一次照两拍");
  const before = a.hubMs.hits;
  const calls = 5;
  for (let i = 0; i < calls; i++) assert.equal((await a.viaWorker(i % 2 ? "?quota=1" : "")).status, 200);
  assert.equal(a.hubMs.hits - before, calls, "之后每次一拍");
  assert.deepEqual(a.hubNet.calls, [], "Hub 仍不自己打网关");
  const b = await setup();
  assert.deepEqual(a.norm(await body(await a.viaWorker("?quota=1"))), b.norm(await body((await b.direct("?quota=1")).r)), "与 Hub 自取一致");
  console.log(`一拍: 人员池 ${calls + 2} 次读, Hub 请求 ${a.hubMs.hits} 次 (改前 ${(calls + 2) * 2} 次)`);
});

test("#1611 接入变了 (加了一条网关): 记着的清单对不上, 这次结果不用, Hub 照原路现取; 回包含新网关; 下次按新清单一拍", async () => {
  const a = await setup();
  await a.viaWorker("");
  await a.svc.add({ name: "VPS2", base: "https://gw2.example.com", token: "tok2" }, 2);
  a.hubNet.calls.length = 0;
  const r = await body(await a.viaWorker(""));
  assert.equal(r.agents.length, 4, "两条网关的 Agent 都在");
  assert.ok(a.hubNet.calls.length > 0, "对不上时 Hub 自己取");
  a.hubNet.calls.length = 0;
  const hits = a.hubMs.hits;
  assert.equal((await body(await a.viaWorker(""))).agents.length, 4);
  assert.deepEqual([a.hubMs.hits - hits, a.hubNet.calls], [1, []], "换上新清单后一拍, Hub 不打网关");
});

test("#23573 Worker 后台取额度超时 (网关慢): Hub 照它重放超时, 不在 DO 里再取 (不等墙钟); 下次仍由 Worker 取", { timeout: 30_000 }, async () => {
  const a = await setup();
  Object.assign(a.workerNet.mode, { quotaLag: QUOTA_WAIT_MS + 300, quotaTimeout: true });
  const first = await body(await a.viaWorker("?quota=1"));
  assert.ok(first.errors?.some((e) => e.error === QUOTA_PENDING), "先回列表, 标额度还在取");
  await Promise.all(a.bg);
  await sleep(LAG * 2);
  assert.deepEqual(a.hubNet.calls, [], "Hub 不自己再取 /quota");
  // 下一次: 记着的清单 (上回在取, 按时限没带额度) 由 Hub 回补取清单, Worker 再取; Hub 仍不自取
  // #23241: 上次的超时并进这次交回, 这次就带出超时 (与 Hub 自取同样的报错), Hub 仍不自取
  const second = await body(await a.viaWorker("?quota=1"));
  assert.ok(second.errors?.length || second.agents.some((x) => x.quotaLeft !== undefined), "这次要么标出额度在取/超时, 要么已由 Worker 补取到");
  assert.deepEqual(a.hubNet.calls, [], "Hub 一直不自己取 /quota");
  assert.ok(a.workerNet.calls.filter((c) => c === "GET /quota").length >= 1);
});

test("#23573 Worker 取额度的超时放进 waitUntil 余量 (30 秒), 列表等待仍 8 秒", async () => {
  const a = await setup();
  await a.viaWorker("?quota=1");
  const { QUOTA_LATER_MS } = await import("../src/ctx/agents-route");
  assert.equal(QUOTA_LATER_MS, 30_000);
});

test("#23573 网关额度超时 (Worker 当场拿到超时): Hub 重放成与自取同样的超时报错, 不自取", { timeout: 30_000 }, async () => {
  const a = await setup();
  a.workerNet.mode.quotaTimeout = true;
  const via = await body(await a.viaWorker("?quota=1"));
  assert.ok(via.errors?.some((e) => /额度取不到: 云端 GET \/quota 60 秒没回/.test(e.error)), JSON.stringify(via.errors));
  assert.deepEqual(a.hubNet.calls, []);
});

test("#23241 第四刀 清单存同机房边缘: 前一次落在实例 A, 这次落在实例 B (内存空) 也一拍, Hub 只收一次; 没有边缘时 B 照两拍", async () => {
  const m = new Map<string, string>();
  const store = { match: async (u: RequestInfo | URL) => (m.has(String(u)) ? new Response(m.get(String(u))) : undefined), put: async (u: RequestInfo | URL, r: Response) => void m.set(String(u), await r.text()), delete: async (u: RequestInfo | URL) => m.delete(String(u)) };
  const edge = { store, secret: "server-secret" } as NextEdge;
  const a = await setup();
  await a.viaWorker("?quota=1", new GwNextCache(), edge);
  await Promise.all(a.bg);
  assert.equal(m.size, 1, "A 把下一次清单写进边缘");
  a.hubMs.hits = 0;
  const viaB = await a.viaWorker("?quota=1", new GwNextCache(), edge);
  assert.equal(viaB.status, 200);
  assert.equal(a.hubMs.hits, 1, "B 内存空也一拍");
  assert.deepEqual(a.hubNet.calls, [], "Hub 不打网关");
  a.hubMs.hits = 0;
  await a.viaWorker("?quota=1", new GwNextCache(), null);
  assert.equal(a.hubMs.hits, 2, "改前: 新实例两拍");
});
