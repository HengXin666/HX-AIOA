// 请求超时 (fix/cli-timeout): 卡住的请求按断网重试 (ctx send 沿用 cid), 长轮询按 wait 加余量不被提前掐断
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "project", id: "j:p1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
// 测试里把单次请求超时压到 300 毫秒, 服务端卡 1.5 秒
const FAST = { HXAIOA_TIMEOUT_MS: "300" };
const HANG_MS = 1500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function logged(handler) {
  const srv = await fakeServer(async (req) => (req.path === `${CTX}/me` ? { json: ME } : handler(req)));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("请求卡住超时后重试, ctx send 沿用同一个 cid", async () => {
  let n = 0;
  const { srv, dir } = await logged(async ({ path }) => {
    if (path !== `${CTX}/send`) return undefined;
    if (n++ === 0) await sleep(HANG_MS);
    return { json: { seq: 4520, ts: 1 } };
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "send", "g1", "好的"], FAST);
    assert.equal(r.code, 0, r.stderr);
    const cids = srv.reqs.filter((x) => x.path === `${CTX}/send`).map((x) => x.body.cid);
    assert.equal(cids.length, 2);
    assert.ok(cids[0]);
    assert.equal(cids[0], cids[1]);
  } finally {
    await srv.close();
  }
});

test("长轮询按 wait 加余量算超时, 服务端挂满 wait 也不被掐断重发", async () => {
  const { srv, dir } = await logged(async ({ path }) => {
    if (path !== `${CTX}/listen`) return undefined;
    await sleep(1000);
    return { json: { trigger: { seq: 4512, room: "g1" }, cursor: 4512 } };
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "listen", "--poll", "--wait", "1", "--json"], FAST);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(srv.reqs.filter((x) => x.path === `${CTX}/listen`).length, 1);
  } finally {
    await srv.close();
  }
});
