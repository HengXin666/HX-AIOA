import assert from "node:assert/strict";
import { test } from "node:test";
import { clientTag, fetchKey, routeKey } from "../src/sql-meter-day";

const req = (ua?: string) => new Request("https://x.test/api/v1/chats/1234567890123/ctx", ua ? { headers: { "User-Agent": ua } } : {});

test("计量入口按 User-Agent 标客户端: 浏览器不标, 安卓 / 命令行 / 脚本带后缀 (#1471)", () => {
  assert.equal(clientTag("Mozilla/5.0 (X11; Linux x86_64) Chrome/131"), "");
  assert.equal(clientTag("okhttp/4.12.0"), "安卓");
  assert.equal(clientTag("hxaioa-cli/0.9.1 node"), "cli");
  assert.equal(clientTag("node"), "接口");
  assert.equal(clientTag(null), "接口");
  assert.equal(fetchKey(req("Mozilla/5.0")), "GET /api/v1/chats/:n/ctx");
  assert.equal(fetchKey(req("okhttp/4.12.0")), "GET /api/v1/chats/:n/ctx · 安卓");
  assert.equal(routeKey("GET /api/v1/chats/{channel}/ctx", req("curl/8.5")), "GET /api/v1/chats/{channel}/ctx · 接口");
  assert.equal(routeKey("GET /api/v1/chats/{channel}/ctx", req("Mozilla/5.0")), "GET /api/v1/chats/{channel}/ctx");
});
