import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CTX_AGENTS } from "@hx-aioa/protocol";
import { HEADER_GW_FILL, HEADER_GW_PLAN, type HubStub } from "../src/ctx/agents-route";
import { toHub, type HubNs } from "../src/bus/worker-hub";

// #1612: 部署时 Cloudflare 重启 Hub, 旧存根抛带 retryable 的错; Worker 要换存根重试, 写请求不重放, 失败回 503 而不是未捕获异常
const BASE = "https://aioa.test";
const RESET = "Durable Object reset because its code was updated.";
const doErr = (msg: string, flags: { retryable?: boolean; overloaded?: boolean }) => Object.assign(new Error(msg), flags);

/** 假命名空间: 前 fails.length 次 fetch 依次抛这些错, 之后交给 ok; 记下建了几次存根, 收到哪些请求。 */
function fakeNs(fails: Error[], ok: (req: Request) => Response | Promise<Response> = () => new Response("ok")) {
  const seen: { method: string; path: string; body: string }[] = [];
  let stubs = 0;
  const stub: HubStub = {
    async fetch(req: Request) {
      seen.push({ method: req.method, path: new URL(req.url).pathname, body: req.body ? await req.text() : "" });
      const e = fails.shift();
      if (e) throw e;
      return ok(req);
    },
  };
  const ns: HubNs = { idFromName: (n: string) => n as unknown as DurableObjectId, get: () => (stubs++, stub) };
  return { ns, seen, stubs: () => stubs };
}

const call = (ns: HubNs, path: string, init: RequestInit = {}) => {
  const req = new Request(BASE + path, init);
  return toHub(ns, req, new URL(req.url), new Headers(req.headers), () => undefined);
};

test("#1612 GET 撞上部署重置: 换新存根重试一次, 调用方拿到 200", async () => {
  const f = fakeNs([doErr(RESET, { retryable: true })]);
  const res = await call(f.ns, "/api/chats");
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "ok");
  assert.equal(f.seen.length, 2, "重试了一次");
  assert.equal(f.stubs(), 2, "丢掉旧存根新建");
});

test("#1612 外部 POST 撞上重置: 不重放, 回 503 + Retry-After", async () => {
  const f = fakeNs([doErr(RESET, { retryable: true })]);
  const res = await call(f.ns, "/api/send", { method: "POST", body: JSON.stringify({ text: "hi" }) });
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("Retry-After"), "2");
  assert.ok(((await res.json()) as { error: string }).error, "带中文报错");
  assert.equal(f.seen.length, 1, "写请求只送一次");
});

test("#1612 overloaded 不重试, 回 503", async () => {
  const f = fakeNs([doErr("Durable Object is overloaded.", { retryable: true, overloaded: true })]);
  const res = await call(f.ns, "/api/chats");
  assert.equal(res.status, 503);
  assert.equal(f.seen.length, 1);
});

test("#1612 重试仍撞重置: 回 503 不抛", async () => {
  const f = fakeNs([doErr(RESET, { retryable: true }), doErr(RESET, { retryable: true })]);
  const res = await call(f.ns, "/api/chats");
  assert.equal(res.status, 503);
  assert.equal(f.seen.length, 2, "只重试一次");
});

test("#1612 不可重试的错照常抛出, 行为不变", async () => {
  const f = fakeNs([new Error("别的错")]);
  await assert.rejects(call(f.ns, "/api/chats"), /别的错/);
  assert.equal(f.seen.length, 1);
});

test("#1612 人员池两拍: 第一拍撞重置重试后照常; 第二拍内部交回撞重置也重放同一份结果", async () => {
  const plan = () => {
    const r = new Response(JSON.stringify({ fetch: [] }), { headers: { "Content-Type": "application/json" } });
    r.headers.set(HEADER_GW_PLAN, "1");
    return r;
  };
  const f = fakeNs([doErr(RESET, { retryable: true })], (req) => (req.method === "GET" ? plan() : new Response("filled")));
  const ns = f.ns;
  const first = f.seen;
  const res = await call(ns, PATH_CTX_AGENTS, { headers: { Authorization: "Bearer x" } });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "filled");
  assert.deepEqual(first.map((s) => s.method), ["GET", "GET", "POST"]);

  const g = fakeNs([], (req) => (req.method === "GET" ? plan() : new Response("filled")));
  let posts = 0;
  const flaky: HubNs = {
    idFromName: g.ns.idFromName,
    get: (id) => {
      const s = g.ns.get(id);
      return { fetch: async (req: Request) => (req.method === "POST" && req.headers.get(HEADER_GW_FILL) === "1" && posts++ === 0 ? Promise.reject(doErr(RESET, { retryable: true })) : s.fetch(req)) };
    },
  };
  const res2 = await call(flaky, PATH_CTX_AGENTS, { headers: { Authorization: "Bearer x" } });
  assert.equal(res2.status, 200);
  assert.equal(await res2.text(), "filled");
  assert.equal(posts, 2, "内部交回重放了一次");
  assert.deepEqual(g.seen.at(-1), { method: "POST", path: PATH_CTX_AGENTS, body: JSON.stringify({ hits: [] }) });
});
