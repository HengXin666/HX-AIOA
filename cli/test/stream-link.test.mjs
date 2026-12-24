// 共用连接层 (#1195): 退避重连, 吊销码, 退回长轮询, 心跳超时, 拉取循环
import assert from "node:assert/strict";
import { test } from "node:test";
import { link, pollLoop, session } from "../src/stream-link.mjs";
import { fakeServer } from "./helpers.mjs";

const closeFrame = (code) => Buffer.from([0x88, 2, code >> 8, code & 0xff]);
const wsUrl = (srv) => new URL("/x", srv.base.replace(/^http/, "ws"));

test("link: 从没连上过第一次握手失败就退回长轮询, 不重试", async () => {
  const srv = await fakeServer(() => undefined);
  try {
    const retries = [];
    const r = await link({ url: wsUrl(srv), headers: {}, onFrame: () => {}, onRetry: (x) => retries.push(x) });
    assert.deepEqual(r, { how: "fallback" });
    assert.equal(retries.length, 0);
    assert.equal(srv.reqs.filter((q) => q.method === "WS").length, 1);
  } finally {
    await srv.close();
  }
});

test("link: 断线按退避重连并每次重算地址, 帧串行交出, 中止后返回 stop", async () => {
  const srv = await fakeServer(() => undefined, { ws: true });
  let n = 0;
  srv.srv.on("ws", (socket) => {
    if (++n === 1) return socket.end(closeFrame(1001));
    srv.push({ t: "a", i: 1 });
    srv.push({ t: "a", i: 2 });
  });
  try {
    const ctl = new AbortController();
    const got = [];
    const retries = [];
    let urls = 0;
    const r = await link({
      url: () => (urls++, new URL(`/x?n=${urls}`, srv.base.replace(/^http/, "ws"))),
      headers: { Authorization: "Bearer t" },
      onRetry: (x) => retries.push(x),
      onFrame: async (f) => {
        await new Promise((ok) => setTimeout(ok, 20));
        got.push(f.i);
        if (got.length === 2) ctl.abort();
      },
      signal: ctl.signal,
    });
    assert.deepEqual(r, { how: "stop" });
    assert.deepEqual(got, [1, 2]);
    assert.equal(retries.length, 1);
    assert.equal(retries[0].code, 1001);
    assert.ok(retries[0].delay >= 1000 && retries[0].delay <= 1500);
    const ws = srv.reqs.filter((q) => q.method === "WS");
    assert.deepEqual(ws.map((q) => q.query.n), ["1", "2"]);
    assert.equal(ws[0].headers.authorization, "Bearer t");
  } finally {
    await srv.close();
  }
});

test("link: 关闭码在 revoked 里直接交回, 不重连; 关闭帧后对端不关 TCP 也能拿到关闭码", async () => {
  const srv = await fakeServer(() => undefined, { ws: true });
  // 只发关闭帧, 不 end, 模拟对端不关 TCP
  srv.srv.on("ws", (socket) => socket.write(closeFrame(4401)));
  try {
    const t0 = Date.now();
    const r = await link({ url: wsUrl(srv), headers: {}, onFrame: () => {}, revoked: [4401] });
    assert.deepEqual(r, { how: "revoked", code: 4401 });
    assert.ok(Date.now() - t0 < 2500);
  } finally {
    await srv.close();
  }
});

test("link: onFallback 给毫秒数时不结束, 隔那么久再试; onFrame 抛错原样抛出", async () => {
  const srv = await fakeServer(() => undefined);
  try {
    let fallbacks = 0;
    const ctl = new AbortController();
    const r = await link({ url: wsUrl(srv), headers: {}, onFrame: () => {}, failsToPoll: 1, onFallback: () => (++fallbacks === 2 ? (ctl.abort(), 10) : 10), signal: ctl.signal });
    assert.deepEqual(r, { how: "stop" });
    assert.equal(fallbacks, 2);
  } finally {
    await srv.close();
  }
  const srv2 = await fakeServer(() => undefined, { ws: true });
  srv2.srv.on("ws", () => srv2.push({ t: "boom" }));
  try {
    await assert.rejects(
      link({ url: wsUrl(srv2), headers: {}, onFrame: () => { throw new Error("坏帧"); } }),
      /坏帧/,
    );
  } finally {
    await srv2.close();
  }
});

test("session: deadBeats 个周期没收到任何帧就当断线, ctl.beat 改周期", async () => {
  const srv = await fakeServer(() => undefined, { ws: true });
  srv.srv.on("ws", () => setTimeout(() => srv.push({ t: "hello", heartbeatS: 0.1 }), 20));
  try {
    let dead = 0;
    const t0 = Date.now();
    const r = await session({ url: wsUrl(srv), headers: {}, pingMs: 10_000, deadBeats: 2, onDead: () => dead++, onFrame: (f, ctl) => f.t === "hello" && ctl.beat(f.heartbeatS) });
    assert.deepEqual(r, { opened: true, code: 0 });
    assert.equal(dead, 1);
    assert.ok(Date.now() - t0 < 2000);
  } finally {
    await srv.close();
  }
});

test("pollLoop: done 交回, wait 歇一下, onError 给毫秒数再试否则抛出, 中止返回 undefined", async () => {
  let i = 0;
  const seen = [];
  const v = await pollLoop({
    step: async () => {
      seen.push(++i);
      if (i === 1) throw new Error("网络");
      if (i === 2) return { wait: 5 };
      if (i === 3) return null;
      return { done: "到了" };
    },
    onError: (_e, fails) => (assert.equal(fails, 1), 5),
  });
  assert.equal(v, "到了");
  assert.deepEqual(seen, [1, 2, 3, 4]);
  await assert.rejects(pollLoop({ step: async () => { throw new Error("401"); } }), /401/);
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 30);
  assert.equal(await pollLoop({ step: () => new Promise(() => {}), signal: ctl.signal }), undefined);
});
