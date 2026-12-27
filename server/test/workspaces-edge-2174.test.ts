import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_RELAY_FALLBACK_HEADER } from "@hx-aioa/protocol";
import { HEADER_GW_NEXT } from "../src/ctx/agents-next";
import { HEADER_GW_FILL } from "../src/ctx/agents-route";
import { WS_PLAN_MISS, planEdge, workspacesViaWorker, type PlanEdge } from "../src/ctx/workspaces";

// #2174: /state 清单另记同机房边缘 (密文), 换了 Worker 实例 (空内存) 也一拍代取, 不进 Hub 陪等
const U = "https://aioa.example.com/api/v1/ctx/workspaces";
const ADMIN = "hxoa-admin-secret-token";
const plan = [{ url: "https://h1.example.com/v1/admin/state", token: ADMIN, ms: 1000 }];
const TTL = 10 * 60_000;

function fakeStore() {
  const m = new Map<string, string>();
  const store: PlanEdge["store"] = {
    match: async (k: RequestInfo | URL) => (m.has(String(k)) ? new Response(m.get(String(k))) : undefined),
    put: async (k: RequestInfo | URL, r: Response) => void m.set(String(k), await r.text()),
    delete: async (k: RequestInfo | URL) => m.delete(String(k)),
  } as PlanEdge["store"];
  return { m, store };
}

function fakeHub(status = () => 200) {
  const seen: Request[] = [];
  const hub = {
    fetch: async (r: Request) => {
      seen.push(r);
      const res = Response.json({ workspaces: [] }, { status: status() });
      if (res.ok && (r.method === "GET" || r.headers.get(HEADER_GW_FILL) === "1") && r.headers.get(HEADER_GW_NEXT) === "1") res.headers.set(HEADER_GW_NEXT, JSON.stringify(plan));
      return res;
    },
  };
  return { seen, hub };
}

const net = (async () => new Response("{}", { status: 200 })) as typeof fetch;
const call = (hub: { fetch: (r: Request) => Promise<Response> }, cache: Map<string, never>, now: number, edge: PlanEdge | null, auth = "Bearer x") => {
  const req = new Request(U, { headers: { Authorization: auth } });
  return workspacesViaWorker(hub, req, new URL(U), new Headers(req.headers), net, () => undefined, cache as never, now, edge);
};

test("换实例: 内存空但边缘记着就一拍 POST fill, 不进 GET; 边缘里看不到管理令牌明文", async () => {
  const { m, store } = fakeStore();
  const edge = planEdge("srv-secret", store)!;
  const { seen, hub } = fakeHub();
  await call(hub, new Map(), 1_000, edge);
  assert.deepEqual(seen.map((r) => r.method), ["GET"], "第一次照原路一拍");
  assert.equal(seen[0]!.headers.get(CTX_RELAY_FALLBACK_HEADER), WS_PLAN_MISS, "两处都没记着, 计量单列");
  assert.equal(m.size, 1, "清单写进边缘");
  assert.ok(![...m.values()].some((v) => v.includes(ADMIN) || v.includes("h1.example.com")), "边缘只存密文");
  seen.length = 0;
  await call(hub, new Map(), 2_000, edge);
  assert.deepEqual(seen.map((r) => r.method), ["POST"], "另一个实例 (空内存) 读边缘一拍代取");
});

test("别的令牌读不到, 过期不用, 没密钥或没 caches 照只记内存", async () => {
  const { store } = fakeStore();
  const edge = planEdge("srv-secret", store)!;
  const { seen, hub } = fakeHub();
  await call(hub, new Map(), 1_000, edge);
  seen.length = 0;
  await call(hub, new Map(), 2_000, edge, "Bearer y");
  assert.deepEqual(seen.map((r) => r.method), ["GET"], "别的令牌不命中");
  seen.length = 0;
  await call(hub, new Map(), 1_000 + TTL + 1, edge);
  assert.deepEqual(seen.map((r) => r.method), ["GET"], "过了 10 分钟不用");
  assert.equal(planEdge(undefined, store), null);
  assert.equal(planEdge("s", null), null);
});

test("密钥换了 (或密文被换) 解不开就当没记着", async () => {
  const { store } = fakeStore();
  const { seen, hub } = fakeHub();
  await call(hub, new Map(), 1_000, planEdge("old", store));
  seen.length = 0;
  await call(hub, new Map(), 2_000, planEdge("new", store));
  assert.deepEqual(seen.map((r) => r.method), ["GET"]);
});

test("Hub 回 401 (令牌吊销) 内存与边缘都删, 下次照原路进 Hub", async () => {
  const { m, store } = fakeStore();
  const edge = planEdge("srv-secret", store)!;
  let code = 200;
  const { seen, hub } = fakeHub(() => code);
  const mem = new Map<string, never>();
  await call(hub, mem, 1_000, edge);
  code = 401;
  seen.length = 0;
  await call(hub, mem, 2_000, edge);
  assert.deepEqual(seen.map((r) => r.method), ["POST"], "记着时照样一拍, 由 Hub 判权限");
  assert.equal(m.size, 0, "边缘删掉");
  seen.length = 0;
  await call(hub, new Map(), 3_000, edge);
  assert.deepEqual(seen.map((r) => r.method), ["GET"], "别的实例也不再命中");
});

test("内容没变且边缘那份还新时不重写边缘", async () => {
  const { store } = fakeStore();
  let puts = 0;
  const counted = { ...store, put: async (k: RequestInfo | URL, r: Response) => ((puts += 1), store.put(k, r)) } as PlanEdge["store"];
  const edge = planEdge("srv-secret", counted)!;
  const { hub } = fakeHub();
  const mem = new Map<string, never>();
  await call(hub, mem, 1_000, edge);
  await call(hub, mem, 2_000, edge);
  await call(hub, mem, 3_000, edge);
  assert.equal(puts, 1, "同样的清单只写一次");
  await call(hub, mem, 1_000 + TTL / 2 + 1, edge);
  assert.equal(puts, 2, "过半寿命续写一次");
});
