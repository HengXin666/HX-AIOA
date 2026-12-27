import assert from "node:assert/strict";
import { test } from "node:test";
import { HANDOFF_MAX, PATH_CTX_HANDOFF, type CtxGrant, type CtxHandoff } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import type { VpsStoreReq, VpsStoreRes } from "../src/feed-store";
import { seal } from "../src/gh/crypto";
import { sha256 } from "../src/auth";
import { HEADER_HANDOFF_ASK, HEADER_HANDOFF_REACH, HandoffWorkerCache, NS_HANDOFF, handoffLatest, handoffMirror, handoffRetire, handoffViaWorker } from "../src/ctx/handoff-vps";

// #23241: 交接包存主人 VPS, 认得出的令牌在 Worker 直接读改写, 不进主 Hub; 认不出, 标死, 过期, 切面不只跑 core, VPS 连不上都照原路进 Hub

const SECRET = "server-secret-for-test";
const TOKEN = "hxc_tok_aaaaaaaaaaaaaaaaaaaa";
const BASE = "https://vps.example";

function vps() {
  const kv = new Map<string, unknown>();
  const state = { up: true, gets: 0, puts: 0 };
  const call = async (req: VpsStoreReq): Promise<VpsStoreRes> => {
    if (!state.up) throw new Error("VPS 不通");
    if (req.op === "get") return { records: req.keys.filter((k) => kv.has(k)).map((k) => ({ key: k, value: JSON.parse(JSON.stringify(kv.get(k))), rev: 1 })) };
    if (req.op === "put") for (const r of req.records) kv.set(r.key, JSON.parse(JSON.stringify(r.value)));
    return {};
  };
  // hxoad pstore 的 HTTP 面 (Worker 直连): POST /v1/admin/pstore/{ns}/get, PUT /v1/admin/pstore/{ns}
  const net = (async (input: string | URL | Request, init?: RequestInit) => {
    if (!state.up) throw new Error("连不上");
    const url = String(input);
    assert.ok(url.startsWith(`${BASE}/v1/admin/pstore/${encodeURIComponent(NS_HANDOFF)}`), url);
    assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer admin-tok");
    const body = JSON.parse(String(init?.body)) as { keys?: string[]; records?: { key: string; value: unknown }[] };
    if (url.endsWith("/get")) {
      state.gets++;
      return new Response(JSON.stringify(await call({ op: "get", keys: body.keys! })));
    }
    state.puts++;
    await call({ op: "put", records: body.records! });
    return new Response(JSON.stringify({ revs: [1] }));
  }) as typeof fetch;
  return { kv, state, call, net };
}

function coreWith(call: (req: VpsStoreReq) => Promise<VpsStoreRes>, extra: { handoffAspect?: boolean } = {}): Core {
  const aspects = (point: string) => {
    if (point === "store.vps.call") return [{ plugin: "hxoa", run: async (input: { req: VpsStoreReq }) => call(input.req) }];
    if (point === "store.vps.reach") return [{ plugin: "hxoa", run: async () => ({ base: BASE, token: sealed }) }];
    if (point === "agent.handoff.save" && extra.handoffAspect) return [{ plugin: "x", run: async (i: unknown, next: (x: unknown) => unknown) => next(i) }];
    return [];
  };
  return { l2a: { aspects }, users: { ownerId: () => "u1", get: () => ({ id: "u1" }) } } as unknown as Core;
}

let sealed = "";
const grant = (over: Partial<CtxGrant> = {}): CtxGrant => ({ id: "ctx_1", uid: "u1", name: "小收口", expires: Date.now() + 3_600_000, ...over }) as CtxGrant;
const h = (progress: string, updated: number): CtxHandoff => ({ progress, conclusions: "", todos: "", memory: "", updated });

function hubFake() {
  const calls: { method: string; ask: string | null; body: string }[] = [];
  const hub = {
    async fetch(req: Request): Promise<Response> {
      calls.push({ method: req.method, ask: req.headers.get(HEADER_HANDOFF_ASK), body: req.method === "PUT" ? await req.text() : "" });
      const res = new Response(JSON.stringify({ via: "hub" }), { headers: { "content-type": "application/json" } });
      res.headers.set(HEADER_HANDOFF_REACH, JSON.stringify({ base: BASE, token: sealed }));
      return res;
    },
  };
  return { hub, calls };
}

const put = (body: unknown, token = TOKEN) => new Request(`https://aioa.example${PATH_CTX_HANDOFF}`, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const get = (token = TOKEN) => new Request(`https://aioa.example${PATH_CTX_HANDOFF}`, { headers: { Authorization: `Bearer ${token}` } });
const run = (hub: ReturnType<typeof hubFake>["hub"], req: Request, v: ReturnType<typeof vps>, c: HandoffWorkerCache) => handoffViaWorker(hub, req, new URL(req.url), new Headers(req.headers), SECRET, v.net, c);

test("没有直连地址: 照原路进 Hub 并问地址, 回包头记下后剥掉", async () => {
  sealed = await seal(SECRET, "admin-tok");
  const v = vps();
  const { hub, calls } = hubFake();
  const c = new HandoffWorkerCache();
  const res = await run(hub, put({ progress: "p1" }), v, c);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.ask, "1");
  assert.equal(calls[0]!.body, JSON.stringify({ progress: "p1" }), "PUT 正文原样交 Hub");
  assert.equal(res!.headers.get(HEADER_HANDOFF_REACH), null, "内部头不外漏");
  assert.ok(c.reach, "记下直连地址");
  assert.equal(await run(hub, new Request("https://aioa.example/api/v1/ctx/me"), v, c), null, "别的路径不管");
});

test("Hub 存过一次后: 同一把令牌的 PUT / GET 在 Worker 读改写, 不进 Hub, 段落合并不丢", async () => {
  sealed = await seal(SECRET, "admin-tok");
  const v = vps();
  const core = coreWith(v.call);
  const g = grant();
  await handoffMirror(core, g, { progress: "旧进度", conclusions: "结论A", todos: "", memory: "记忆", updated: 1000 }, await sha256(TOKEN));
  const { hub, calls } = hubFake();
  const c = new HandoffWorkerCache();
  c.learn(new Response(null, { headers: { [HEADER_HANDOFF_REACH]: JSON.stringify({ base: BASE, token: sealed }) } }), Date.now());
  const res = await run(hub, put({ progress: "新进度", todos: "T" }), v, c);
  assert.equal(calls.length, 0, "不进 Hub");
  const out = (await res!.json()) as CtxHandoff;
  assert.deepEqual([out.progress, out.conclusions, out.todos, out.memory], ["新进度", "结论A", "T", "记忆"]);
  const got = (await (await run(hub, get(), v, c))!.json()) as CtxHandoff;
  assert.equal(got.progress, "新进度");
  assert.equal(calls.length, 0);
  // Hub 读时取 VPS 那份 (更新) 而不是库里旧的
  const latest = await handoffLatest(core, g, h("库里旧的", 1000));
  assert.equal(latest?.progress, "新进度");
  // 别的令牌认不出 (VPS 里没有它的 hash): 进 Hub, 不串人
  await run(hub, put({ progress: "别人" }, "hxc_other_bbbbbbbbbbbbbbbb"), v, c);
  assert.equal(calls.length, 1);
  assert.equal(((await (await run(hub, get(), v, c))!.json()) as CtxHandoff).progress, "新进度");
});

test("吊销或重置标死, 到期, 换了令牌, 切面不只跑 core: 都照原路进 Hub", async () => {
  sealed = await seal(SECRET, "admin-tok");
  const hash = await sha256(TOKEN);
  const learn = (c: HandoffWorkerCache) => c.learn(new Response(null, { headers: { [HEADER_HANDOFF_REACH]: JSON.stringify({ base: BASE, token: sealed }) } }), Date.now());
  for (const [name, prep] of [
    ["吊销", async (core: Core) => (await handoffMirror(core, grant(), h("x", 1), hash), await handoffRetire(core, "ctx_1"))],
    ["到期", async (core: Core) => handoffMirror(core, grant({ expires: Date.now() - 1 }), h("x", 1), hash)],
    ["重置后旧令牌", async (core: Core) => (await handoffMirror(core, grant(), h("x", 1), hash), await handoffMirror(core, grant(), h("x", 2), await sha256("hxc_new_cccccccccccccccc")))],
  ] as const) {
    const v = vps();
    await prep(coreWith(v.call));
    const { hub, calls } = hubFake();
    const c = new HandoffWorkerCache();
    learn(c);
    await run(hub, put({ progress: "p" }), v, c);
    assert.equal(calls.length, 1, `${name}: 进 Hub`);
  }
  const v = vps();
  await handoffMirror(coreWith(v.call, { handoffAspect: true }), grant(), h("x", 1), hash);
  const { hub, calls } = hubFake();
  const c = new HandoffWorkerCache();
  learn(c);
  await run(hub, put({ progress: "p" }), v, c);
  assert.equal(calls.length, 1, "agent.handoff.save 上有切面: 进 Hub 照跑切面");
});

test("VPS 连不上, 补丁不合法, 超长: 进 Hub 不丢那次存; Hub 读时 VPS 不通用库里的", async () => {
  sealed = await seal(SECRET, "admin-tok");
  const v = vps();
  const core = coreWith(v.call);
  await handoffMirror(core, grant(), h("x", 1), await sha256(TOKEN));
  const { hub, calls } = hubFake();
  const c = new HandoffWorkerCache();
  c.learn(new Response(null, { headers: { [HEADER_HANDOFF_REACH]: JSON.stringify({ base: BASE, token: sealed }) } }), Date.now());
  await run(hub, put({ bogus: "1" }), v, c);
  await run(hub, put({ progress: "长".repeat(HANDOFF_MAX + 1) }), v, c);
  v.state.up = false;
  await run(hub, put({ progress: "断网时" }), v, c);
  assert.equal(calls.length, 3);
  assert.equal(calls[2]!.body, JSON.stringify({ progress: "断网时" }));
  assert.equal((await handoffLatest(core, grant(), h("库里", 5)))?.progress, "库里");
  // Hub 存写 VPS 时 VPS 那份更新: 留 VPS 的正文
  v.state.up = true;
  await handoffMirror(core, grant(), h("Worker 后存的", 9999), undefined);
  await handoffMirror(core, grant(), h("Hub 读到的旧库", 10), await sha256(TOKEN));
  assert.equal((await handoffLatest(core, grant(), null))?.progress, "Worker 后存的");
});
