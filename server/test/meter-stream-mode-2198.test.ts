import assert from "node:assert/strict";
import { test } from "node:test";
import { closeWho } from "../src/sql-meter-hub";
import { routeKey } from "../src/sql-meter-day";

const go = { "User-Agent": "Go-http-client/1.1" };
const at = (path: string, headers: Record<string, string> = {}) => new Request(`https://x.test${path}`, { headers });

test("/ctx/stream 入口按连法分开: 读副本带接入前 8 位, 别的 WS, 长轮询; 只给认不出的程序, 浏览器与命令行和别的路径不变 (#2198)", () => {
  const k = "GET /api/v1/ctx/stream";
  assert.equal(routeKey(k, at("/api/v1/ctx/stream?relay=1&ro=1&agents=1&hxoa=9e62a7b82ffb", { ...go, Upgrade: "websocket" })), `${k} · 接口 Go-http-client · relay · 9e62a7b8`);
  assert.equal(routeKey(k, at("/api/v1/ctx/stream?relay=1", { ...go, Upgrade: "websocket" })), `${k} · 接口 Go-http-client · relay`);
  assert.equal(routeKey(k, at("/api/v1/ctx/stream?room=1", { ...go, Upgrade: "websocket" })), `${k} · 接口 Go-http-client · ws`);
  assert.equal(routeKey(k, at("/api/v1/ctx/stream?wait=55", go)), `${k} · 接口 Go-http-client · poll`);
  assert.equal(routeKey(k, at("/api/v1/ctx/stream?wait=55", { "User-Agent": "Mozilla/5.0" })), k);
  assert.equal(routeKey(k, at("/api/v1/ctx/stream?wait=55", { "User-Agent": "hxaioa-cli/0.9.83 node" })), `${k} · cli`);
  assert.equal(routeKey("GET /api/v1/ctx/me", at("/api/v1/ctx/me?relay=1", go)), "GET /api/v1/ctx/me · 接口 Go-http-client");
});

test("ws close 按附件带连接类别: 读副本 / Worker 代等 / 外接令牌流, 人的连接与读不出附件不带 (#2198)", () => {
  const ws = (a: unknown) => ({ deserializeAttachment: () => a });
  assert.equal(closeWho(ws({ relay: true, hxoa: "ea377dffba09", stream: {} })), " · relay · ea377dff");
  assert.equal(closeWho(ws({ relay: true, stream: {} })), " · relay");
  assert.equal(closeWho(ws({ held: true, stream: {} })), " · 代等");
  assert.equal(closeWho(ws({ stream: { rooms: [] } })), " · ctx流");
  assert.equal(closeWho(ws({ device: "web", uid: "u" })), "");
  assert.equal(closeWho(ws(null)), "");
  assert.equal(closeWho({ deserializeAttachment: () => { throw new Error("gone"); } }), "");
  assert.equal(closeWho(undefined), "");
});
