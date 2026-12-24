// 本地 wrangler (workerd) 发了关闭帧不关 TCP, 而 WS 握手复用了之前 HTTP 请求留下的长连接: 照样拿到服务端的关闭码 (#1195)
import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "../src/stream-link.mjs";
import { fakeServer } from "./helpers.mjs";

const REVOKED = 4401;
const closeFrame = (code) => Buffer.from([0x88, 2, code >> 8, code & 0xff]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("session: 握手复用先前的 HTTP 长连接, 对端只发关闭帧不关 TCP, 交回 4401 而不是 0", async () => {
  const srv = await fakeServer(() => ({ json: {} }), { ws: true });
  const ports = { http: new Set(), ws: null };
  srv.srv.on("request", (req) => ports.http.add(req.socket.remotePort));
  srv.srv.on("ws", (socket) => {
    ports.ws = socket.remotePort;
    socket.removeAllListeners("data");
    setTimeout(() => socket.write(closeFrame(REVOKED)), 100);
  });
  try {
    await fetch(`${srv.base}/me`).then((r) => r.text());
    await sleep(50);
    // 之后的新连接一律拆掉, 握手只能走上面那条
    srv.srv.on("connection", (c) => c.destroy());
    const r = await session({ url: new URL("/x", srv.base.replace(/^http/, "ws")), headers: {}, onFrame: () => {} });
    assert.ok(ports.http.has(ports.ws), "握手应复用 HTTP 那条连接");
    assert.deepEqual(r, { opened: true, code: REVOKED });
  } finally {
    await srv.close();
  }
});
