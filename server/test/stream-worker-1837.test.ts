import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchViaWorker, streamViaWorker } from "../src/ctx/stream-worker";
import { CTX_REVOKED_CODE } from "../src/ctx/constants";
import { toHub } from "../src/bus/worker-hub";
import { routeKey } from "../src/sql-meter-day";

// #1837: /ctx/stream 与 /ctx/dispatch/{id} 带 wait 的长轮询在 Worker 里等, DO 只收不等的请求 (wait=0) 与一条可休眠 WS
const BASE = "https://aioa.test";
const H = new Headers({ Authorization: "Bearer hxc_x", "User-Agent": "hxaioa-cli/1" });
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

class Sock extends EventTarget {
  closed = false;
  accept(): void {}
  close(): void {
    this.closed = true;
  }
  frame(f: object): void {
    this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(f) }));
  }
  shut(code: number): void {
    this.dispatchEvent(Object.assign(new Event("close"), { code }));
  }
}

/** 假 DO: 不等的请求按 answer 回, 带 Upgrade 的给一条假 WS; 记下每一问。 */
function fakeHub(answer: (url: URL, n: number) => unknown, status = 200) {
  const calls: { url: URL; upgrade: boolean }[] = [];
  const socks: Sock[] = [];
  let n = 0;
  const hub = {
    fetch: async (r: Request) => {
      const url = new URL(r.url);
      const upgrade = r.headers.get("Upgrade") === "websocket";
      calls.push({ url, upgrade });
      if (upgrade) {
        const s = new Sock();
        socks.push(s);
        return Object.assign(new Response(null), { webSocket: s }) as Response;
      }
      return new Response(JSON.stringify(answer(url, n++)), { status, headers: { "Content-Type": "application/json" } });
    },
  };
  return { hub, calls, socks };
}

const plain = (c: { url: URL; upgrade: boolean }[]) => c.filter((x) => !x.upgrade);

test("stream: 首问有事件马上回, DO 只收到 wait=0", async () => {
  const f = fakeHub(() => ({ events: [{ cursor: 5 }], cursor: 5, head: 5 }));
  const url = new URL(`${BASE}/api/v1/ctx/stream?cursor=3&wait=25`);
  const res = await streamViaWorker(f.hub, new Request(url, { headers: H }), url, H);
  assert.deepEqual((await res!.json()).events, [{ cursor: 5 }]);
  assert.deepEqual(f.calls.map((c) => c.url.searchParams.get("wait")), ["0"]);
});

test("stream: 空批就从它的 cursor 开 WS 等, 有事件的帧来了不等地再问一次; 吊销照样再问 (DO 回 401)", async () => {
  const f = fakeHub((_u, n) => (n === 0 ? { events: [], cursor: 9, head: 9 } : { events: [{ cursor: 10 }], cursor: 10, head: 10 }));
  const url = new URL(`${BASE}/api/v1/ctx/stream?cursor=3&wait=25&room=g1`);
  const p = streamViaWorker(f.hub, new Request(url, { headers: H }), url, H);
  await tick();
  assert.equal(f.socks.length, 1);
  const ws = f.calls.find((c) => c.upgrade)!.url;
  assert.equal(ws.searchParams.get("cursor"), "9");
  assert.equal(ws.searchParams.get("room"), "g1", "过滤原样带上");
  assert.equal(ws.searchParams.has("wait"), false);
  f.socks[0]!.frame({ t: "ctx_stream_hello", cursor: 9 });
  f.socks[0]!.frame({ t: "ctx_op", event: {} });
  await tick();
  assert.equal(f.socks[0]!.closed, false, "hello 与操作状态帧不算");
  f.socks[0]!.frame({ t: "ctx_stream", events: [{ cursor: 10 }], cursor: 10 });
  const res = await p;
  assert.deepEqual((await res!.json()).events, [{ cursor: 10 }]);
  assert.ok(f.socks[0]!.closed);
  assert.deepEqual(plain(f.calls).map((c) => [c.url.searchParams.get("wait"), c.url.searchParams.get("cursor")]), [["0", "3"], ["0", "9"]]);

  const g = fakeHub((_u, n) => (n === 0 ? { events: [], cursor: 9, head: 9 } : { ok: false }), 200);
  const q = streamViaWorker(g.hub, new Request(url, { headers: H }), url, H);
  await tick();
  g.socks[0]!.shut(CTX_REVOKED_CODE);
  await q;
  assert.equal(plain(g.calls).length, 2, "吊销后再问一次由 DO 回 401");
});

test("stream: 到点回首问的空批, 不再进 DO; 没带 wait 按默认 55 秒等 (#2003), wait=0 / relay / WS 不归它", async () => {
  const f = fakeHub(() => ({ events: [], cursor: 9, head: 9 }));
  const url = new URL(`${BASE}/api/v1/ctx/stream?cursor=3&wait=1`);
  const res = await streamViaWorker(f.hub, new Request(url, { headers: H }), url, H);
  assert.equal((await res!.json()).cursor, 9);
  assert.equal(plain(f.calls).length, 1);
  assert.equal(f.calls.filter((c) => c.upgrade).length, 1);
  for (const q of ["wait=0", "relay=1&wait=5"]) {
    const u = new URL(`${BASE}/api/v1/ctx/stream?${q}`);
    assert.equal(await streamViaWorker(f.hub, new Request(u, { headers: H }), u, H), null, q);
  }
  const u = new URL(`${BASE}/api/v1/ctx/stream`);
  const up = new Headers(H);
  up.set("Upgrade", "websocket");
  assert.equal(await streamViaWorker(f.hub, new Request(u, { headers: up }), u, up), null);
  const d = fakeHub(() => ({ events: [{ cursor: 1 }], cursor: 1 }));
  await streamViaWorker(d.hub, new Request(u, { headers: H }), u, H);
  assert.equal(d.calls[0]!.url.searchParams.get("wait"), "0", "没带 wait 也经 Worker 等");
});

test("dispatch: 还没回复就开 kind=ask_reply 的 WS, 连上先取一次, 收到这条的帧再取, 回复到即回 (带 waited)", async () => {
  let done = false;
  const f = fakeHub(() => (done ? { pending: false, replies: ["好"] } : { pending: true, replies: [] }));
  const url = new URL(`${BASE}/api/v1/ctx/dispatch/hark_m1?wait=30`);
  const p = dispatchViaWorker(f.hub, new Request(url, { headers: H }), url, H);
  await tick();
  const ws = f.calls.find((c) => c.upgrade)!.url;
  assert.equal(ws.pathname, "/api/v1/ctx/stream");
  assert.equal(ws.searchParams.get("kind"), "ask_reply");
  f.socks[0]!.frame({ t: "ctx_stream_hello", ask: true });
  await tick();
  f.socks[0]!.frame({ t: "ctx_ask", event: { messageId: "m2" } });
  await tick();
  assert.equal(plain(f.calls).length, 2, "别的 ask 的帧不取");
  done = true;
  f.socks[0]!.frame({ t: "ctx_ask", event: { messageId: "m1" } });
  const body = await (await p)!.json();
  assert.deepEqual(body, { pending: false, replies: ["好"], waited: true });
  assert.ok(plain(f.calls).every((c) => c.url.searchParams.get("wait") === "0"));
  assert.equal(plain(f.calls).length, 3);
  assert.ok(f.socks[0]!.closed);
});

test("dispatch: 到点回 pending 带 waited; 已回复不开 WS; 不带 wait 与报错原样; dispatch-bridge 不归它", async () => {
  const f = fakeHub(() => ({ pending: true }));
  const url = new URL(`${BASE}/api/v1/ctx/dispatch/m1?wait=1`);
  assert.deepEqual(await (await dispatchViaWorker(f.hub, new Request(url, { headers: H }), url, H))!.json(), { pending: true, waited: true });
  const g = fakeHub(() => ({ pending: false }));
  assert.deepEqual(await (await dispatchViaWorker(g.hub, new Request(url, { headers: H }), url, H))!.json(), { pending: false, waited: true });
  assert.equal(g.socks.length, 0);
  const e = fakeHub(() => ({ ok: false, error: "不是你的" }), 403);
  assert.equal((await dispatchViaWorker(e.hub, new Request(url, { headers: H }), url, H))!.status, 403);
  for (const q of ["dispatch/m1", "dispatch-bridge?wait=5"]) {
    const u = new URL(`${BASE}/api/v1/ctx/${q}`);
    assert.equal(await dispatchViaWorker(f.hub, new Request(u, { headers: H }), u, H), null, q);
  }
});

test("Worker 入口挂上了: toHub 把带 wait 的流长轮询交给 Worker 代等", async () => {
  const seen: string[] = [];
  const ns = { idFromName: () => ({}), get: () => ({ fetch: async (r: Request) => (seen.push(r.url), new Response(JSON.stringify({ events: [{ cursor: 1 }], cursor: 1 }), { headers: { "Content-Type": "application/json" } })) }) };
  const url = new URL(`${BASE}/api/v1/ctx/stream?wait=20`);
  await toHub(ns as never, new Request(url, { headers: H }), url, H, () => undefined);
  assert.equal(new URL(seen[0]!).searchParams.get("wait"), "0");
});

test("计量入口带等待的调用方 (第 0 步): 只认协议里那几种, 回落原因照旧在最后", () => {
  const req = (h: Record<string, string>) => new Request(`${BASE}/api/v1/ctx/stream`, { headers: { "User-Agent": "hxaioa-cli/1", ...h } });
  assert.equal(routeKey("GET /api/v1/ctx/stream", req({ "X-Aioa-Caller": "sub" })), "GET /api/v1/ctx/stream · cli · sub");
  assert.equal(routeKey("GET /api/v1/ctx/stream", req({ "X-Aioa-Caller": "confirm", "X-Aioa-Relay-Fallback": "relay_down" })), "GET /api/v1/ctx/stream · cli · confirm · 回落 relay_down");
  assert.equal(routeKey("GET /api/v1/ctx/stream", req({ "X-Aioa-Caller": "poll" })), "GET /api/v1/ctx/stream · cli");
});
