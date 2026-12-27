import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CTX_HANDOFF, type CtxGrant, type CtxHandoff } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import type { VpsStoreReq, VpsStoreRes } from "../src/feed-store";
import { seal } from "../src/gh/crypto";
import { sha256 } from "../src/auth";
import { HEADER_HANDOFF_REACH, HandoffWorkerCache, NS_HANDOFF, handoffMirror, handoffViaWorker } from "../src/ctx/handoff-vps";

// #2081: 直连地址另存边缘缓存, 换了 Worker 实例 (实例内存空) 也不用先进主 Hub 问一次; 超过 10 分钟的不用

const SECRET = "server-secret-for-test";
const TOKEN = "hxc_tok_aaaaaaaaaaaaaaaaaaaa";
const BASE = "https://vps.example";
const REACH_TTL_MS = 10 * 60_000;

function edgeFake() {
  const m = new Map<string, string>();
  const edge = {
    async match(url: RequestInfo | URL) {
      const v = m.get(String(url));
      return v === undefined ? undefined : new Response(v);
    },
    async put(url: RequestInfo | URL, res: Response) {
      m.set(String(url), await res.text());
    },
  };
  return { m, edge: () => edge as unknown as Cache };
}

function vps() {
  const kv = new Map<string, unknown>();
  const call = async (req: VpsStoreReq): Promise<VpsStoreRes> => {
    if (req.op === "get") return { records: req.keys.filter((k) => kv.has(k)).map((k) => ({ key: k, value: JSON.parse(JSON.stringify(kv.get(k))), rev: 1 })) };
    if (req.op === "put") for (const r of req.records) kv.set(r.key, JSON.parse(JSON.stringify(r.value)));
    return {};
  };
  const net = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    assert.ok(url.startsWith(`${BASE}/v1/admin/pstore/${encodeURIComponent(NS_HANDOFF)}`), url);
    const body = JSON.parse(String(init?.body)) as { keys?: string[]; records?: { key: string; value: unknown }[] };
    if (url.endsWith("/get")) return new Response(JSON.stringify(await call({ op: "get", keys: body.keys! })));
    await call({ op: "put", records: body.records! });
    return new Response(JSON.stringify({ revs: [1] }));
  }) as typeof fetch;
  return { call, net };
}

let sealed = "";
const core = (call: (req: VpsStoreReq) => Promise<VpsStoreRes>): Core =>
  ({
    l2a: {
      aspects: (point: string) => {
        if (point === "store.vps.call") return [{ plugin: "hxoa", run: async (input: { req: VpsStoreReq }) => call(input.req) }];
        if (point === "store.vps.reach") return [{ plugin: "hxoa", run: async () => ({ base: BASE, token: sealed }) }];
        return [];
      },
    },
    users: { ownerId: () => "u1", get: () => ({ id: "u1" }) },
  }) as unknown as Core;

function hubFake() {
  const calls: string[] = [];
  const hub = {
    async fetch(req: Request): Promise<Response> {
      calls.push(req.method);
      const res = new Response(JSON.stringify({ via: "hub" }), { headers: { "content-type": "application/json" } });
      res.headers.set(HEADER_HANDOFF_REACH, JSON.stringify({ base: BASE, token: sealed }));
      return res;
    },
  };
  return { hub, calls };
}

const put = (body: unknown) => new Request(`https://aioa.example${PATH_CTX_HANDOFF}`, { method: "PUT", headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body) });

test("一个实例从 Hub 学到直连地址后, 同机房新实例从边缘缓存读到, 直接在 Worker 存, 不进 Hub", async () => {
  sealed = await seal(SECRET, "admin-tok");
  const v = vps();
  await handoffMirror(core(v.call), { id: "ctx_1", uid: "u1", name: "x", expires: Date.now() + 3_600_000 } as CtxGrant, { progress: "旧", conclusions: "", todos: "", memory: "", updated: 1 }, await sha256(TOKEN));
  const e = edgeFake();
  const { hub, calls } = hubFake();
  const run = (c: HandoffWorkerCache, req: Request) => handoffViaWorker(hub, req, new URL(req.url), new Headers(req.headers), SECRET, v.net, c);
  await run(new HandoffWorkerCache(e.edge), put({ progress: "第一次" }));
  assert.equal(calls.length, 1, "第一个实例没有地址: 进 Hub 问一次");
  assert.equal(e.m.size, 1, "学到的地址存进边缘缓存");
  assert.ok(!String([...e.m.values()][0]).includes("admin-tok"), "边缘缓存里只有密文");
  const fresh = new HandoffWorkerCache(e.edge);
  const res = await run(fresh, put({ progress: "第二次" }));
  assert.equal(calls.length, 1, "新实例不进 Hub");
  assert.equal(((await res!.json()) as CtxHandoff).progress, "第二次");
  assert.ok(fresh.reach, "读到后记进实例内存");
});

test("边缘缓存里超过 10 分钟的地址不用, 没有边缘缓存 (node) 照原路进 Hub", async () => {
  sealed = await seal(SECRET, "admin-tok");
  const e = edgeFake();
  e.m.set("https://handoff.aioa.internal/reach", JSON.stringify({ base: BASE, token: sealed, at: Date.now() - REACH_TTL_MS - 1 }));
  assert.equal(await new HandoffWorkerCache(e.edge).reachNow(Date.now()), null);
  e.m.set("https://handoff.aioa.internal/reach", "不是 JSON");
  assert.equal(await new HandoffWorkerCache(e.edge).reachNow(Date.now()), null);
  assert.equal(await new HandoffWorkerCache(() => null).reachNow(Date.now()), null);
  assert.equal(await new HandoffWorkerCache().reachNow(Date.now()), null, "node 里没有 caches");
});
