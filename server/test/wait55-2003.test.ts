import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { CTX_DEFAULT_WAIT_S, CTX_MAX_WAIT_S, CTX_STREAM_DEFAULT_WAIT_S, CTX_STREAM_MAX_WAIT_S } from "@hx-aioa/protocol";
import { listenViaWorker } from "../src/ctx/listen-worker";
import { streamViaWorker } from "../src/ctx/stream-worker";

// #2003: 长轮询不带 wait 默认挂 55 秒 (= 上限); 帧来了照旧马上回; 连不上 DO 的 WS 时只睡 25 秒再问 (降级节奏同改前)
const BASE = "https://aioa.test";
const H = new Headers({ Authorization: "Bearer hxc_x", "User-Agent": "hxaioa-cli/1" });
const S = 1000;

class Sock extends EventTarget {
  closed = false;
  accept(): void {}
  close(): void {
    this.closed = true;
  }
  frame(f: object): void {
    this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(f) }));
  }
}

/** 假 DO: 不等的请求按 answer 回, 带 Upgrade 的给一条假 WS (ws=false 时连不上); 记下每一问。 */
function fakeHub(answer: (url: URL, n: number) => Response, ws = true) {
  const calls: { url: URL; upgrade: boolean }[] = [];
  const socks: Sock[] = [];
  let n = 0;
  const hub = {
    fetch: async (r: Request) => {
      const url = new URL(r.url);
      const upgrade = r.headers.get("Upgrade") === "websocket";
      calls.push({ url, upgrade });
      if (upgrade) {
        if (!ws) throw new Error("DO 不通");
        const s = new Sock();
        socks.push(s);
        return Object.assign(new Response(null), { webSocket: s }) as Response;
      }
      return answer(url, n++);
    },
  };
  return { hub, calls, socks };
}

const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { "Content-Type": "application/json" } });
const idleListen = () => new Response(null, { status: 204, headers: { "X-Ctx-Cursor": "9" } });
const emptyBatch = () => json({ events: [], cursor: 9, head: 9 });
const plain = (c: { upgrade: boolean }[]) => c.filter((x) => !x.upgrade).length;
const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
};

/** 跑一个长轮询, 返回 "到 at 秒时是否已回"。 */
async function settledAt(p: Promise<unknown>, at: number): Promise<boolean> {
  let done = false;
  void p.then(() => (done = true));
  await flush();
  mock.timers.tick(at * S);
  await flush();
  return done;
}

function timed(name: string, fn: () => Promise<void>) {
  test(name, async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      await fn();
    } finally {
      mock.timers.reset();
    }
  });
}

test("协议: 默认等于上限 55 秒", () => {
  assert.equal(CTX_DEFAULT_WAIT_S, 55);
  assert.equal(CTX_STREAM_DEFAULT_WAIT_S, 55);
  assert.equal(CTX_DEFAULT_WAIT_S, CTX_MAX_WAIT_S);
  assert.equal(CTX_STREAM_DEFAULT_WAIT_S, CTX_STREAM_MAX_WAIT_S);
});

timed("listen: 不带 wait 挂满 55 秒才回空闲, 54.9 秒时还挂着, 到点关 WS 再问一次", async () => {
  const f = fakeHub(() => idleListen());
  const url = new URL(`${BASE}/api/v1/ctx/listen?cursor=3`);
  const p = listenViaWorker(f.hub, new Request(url, { headers: H }), url, H);
  assert.equal(await settledAt(p, 54.9), false);
  assert.equal(f.socks.length, 1);
  assert.equal(f.socks[0]!.closed, false);
  assert.equal(await settledAt(p, 0.1), true);
  assert.equal((await p)!.status, 204);
  assert.ok(f.socks[0]!.closed);
  assert.equal(plain(f.calls), 2, "空等一轮仍是 首问 + 到点再问");
});

timed("listen: 挂着时触发帧到了马上回, 不等到点", async () => {
  const f = fakeHub((_u, n) => (n === 0 ? idleListen() : json({ trigger: { seq: 12 }, cursor: 12 })));
  const url = new URL(`${BASE}/api/v1/ctx/listen?cursor=3&format=json`);
  const p = listenViaWorker(f.hub, new Request(url, { headers: H }), url, H);
  assert.equal(await settledAt(p, 3), false);
  f.socks[0]!.frame({ t: "ctx_trigger", packet: { cursor: 12 } });
  await flush();
  assert.equal(await settledAt(p, 0), true);
  assert.equal((await (await p)!.json()).cursor, 12);
  assert.equal(f.calls.at(-1)!.url.searchParams.get("cursor"), "11", "按 seq - 1 再出一次");
});

timed("listen: 连不上 DO 的 WS 时睡 25 秒就再问, 不跟着 55 秒", async () => {
  const f = fakeHub(() => idleListen(), false);
  const url = new URL(`${BASE}/api/v1/ctx/listen?cursor=3`);
  const p = listenViaWorker(f.hub, new Request(url, { headers: H }), url, H);
  assert.equal(await settledAt(p, 24.9), false);
  assert.equal(await settledAt(p, 0.1), true);
  assert.equal(plain(f.calls), 2);
});

timed("listen: 客户端给的 wait 照旧 (老 CLI 25 秒不被拉长), 超上限压到 55", async () => {
  for (const [q, at] of [["wait=25", 25], ["wait=99", 55]] as const) {
    const f = fakeHub(() => idleListen());
    const url = new URL(`${BASE}/api/v1/ctx/listen?cursor=3&${q}`);
    const p = listenViaWorker(f.hub, new Request(url, { headers: H }), url, H);
    assert.equal(await settledAt(p, at - 0.1), false, q);
    assert.equal(await settledAt(p, 0.1), true, q);
  }
});

timed("stream: 不带 wait 挂满 55 秒回空批 (cursor = hello 的 head, 不再进 DO); 有事件的帧马上回", async () => {
  const f = fakeHub(() => emptyBatch());
  const url = new URL(`${BASE}/api/v1/ctx/stream?cursor=3`);
  const p = streamViaWorker(f.hub, new Request(url, { headers: H }), url, H);
  await flush();
  f.socks[0]!.frame({ t: "ctx_stream_hello", cursor: 3, head: 9 });
  assert.equal(await settledAt(p, 54.9), false);
  assert.equal(await settledAt(p, 0.1), true);
  assert.equal((await (await p)!.json()).cursor, 9);
  assert.equal(plain(f.calls), 0, "空等一轮 DO 只进 WS 一次 (#23241)");

  const g = fakeHub(() => json({ events: [{ cursor: 10 }], cursor: 10, head: 10 }));
  const q = streamViaWorker(g.hub, new Request(url, { headers: H }), url, H);
  await flush();
  g.socks[0]!.frame({ t: "ctx_stream_hello", cursor: 3, head: 9 });
  assert.equal(await settledAt(q, 2), false);
  g.socks[0]!.frame({ t: "ctx_stream", events: [{ cursor: 10 }], cursor: 10 });
  await flush();
  assert.equal(await settledAt(q, 0), true);
  assert.deepEqual((await (await q)!.json()).events, [{ cursor: 10 }]);
  assert.equal(plain(g.calls), 1);
});

timed("stream: 连不上 DO 的 WS 时睡 25 秒回空批, 不跟着 55 秒", async () => {
  const f = fakeHub(() => emptyBatch(), false);
  const url = new URL(`${BASE}/api/v1/ctx/stream?cursor=3`);
  const p = streamViaWorker(f.hub, new Request(url, { headers: H }), url, H);
  assert.equal(await settledAt(p, 24.9), false);
  assert.equal(await settledAt(p, 0.1), true);
  assert.equal((await (await p)!.json()).cursor, 9);
});
