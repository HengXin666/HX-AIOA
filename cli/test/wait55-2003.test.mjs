// #2003: 长轮询默认 wait 55 秒 (协议 CTX_DEFAULT_WAIT_S / CTX_STREAM_DEFAULT_WAIT_S), 读超时跟着 wait 留 15 秒余量; --wait / --timeout 照旧
import assert from "node:assert/strict";
import { test } from "node:test";
import { longPollTimeout, REQUEST_TIMEOUT_MS } from "../src/http.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const TOKEN = "hxc_test";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", id: "g1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
const PACKET_TEXT = "cursor=4512\n## 触发\n#4512 01:02 恒心: @Codex 你来看看";

async function setup(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)), { ws: true });
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, TOKEN]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

const waits = (srv, path) => srv.reqs.filter((r) => r.method === "GET" && r.path === path).map((r) => r.query.wait);

test("读超时 = wait + 普通超时: 55 秒挂满还有 15 秒余量, 在 CF 边缘 100 秒空闲限之内", () => {
  assert.equal(REQUEST_TIMEOUT_MS, 15_000);
  assert.equal(longPollTimeout(55), 70_000);
  assert.ok(longPollTimeout(55) < 100_000);
  assert.equal(longPollTimeout(0), REQUEST_TIMEOUT_MS);
});

test("ctx listen --poll 不给 --wait 时挂 55 秒; --wait 照旧, --timeout 剩得少时只挂剩下的", async () => {
  const { srv, dir } = await setup(({ path }) => (path === `${CTX}/listen` ? { text: PACKET_TEXT, headers: { "X-Ctx-Cursor": "4512", "X-Ctx-Room": "g1" } } : undefined));
  try {
    const a = await run(dir, srv.base, ["ctx", "listen", "--poll"]);
    assert.equal(a.code, 0, a.stderr);
    assert.deepEqual(waits(srv, `${CTX}/listen`), ["55"]);
    const b = await run(dir, srv.base, ["ctx", "listen", "--poll", "--wait", "25"]);
    assert.equal(b.code, 0, b.stderr);
    const c = await run(dir, srv.base, ["ctx", "listen", "--poll", "--timeout", "7"]);
    assert.equal(c.code, 0, c.stderr);
    assert.deepEqual(waits(srv, `${CTX}/listen`), ["55", "25", "7"]);
  } finally {
    await srv.close();
  }
});

test("ctx watch --poll 不给 --wait 时挂 55 秒 (同读副本与回落)", async () => {
  const { srv, dir } = await setup(({ path }) => (path === `${CTX}/stream` ? { json: { events: [], cursor: 9, head: 9 } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--poll", "--timeout", "1"]);
    assert.equal(r.code, 2, r.stderr);
    const w = waits(srv, `${CTX}/stream`);
    assert.ok(w.length >= 1);
    assert.ok(w.every((x) => x === "55"), w.join(","));
  } finally {
    await srv.close();
  }
});
