// hxaioa ctx send 的 cid (#332): 每次调用一个 cid, 自身重试沿用, --cid 显式指定, 服务端据此去重
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "project", id: "j:p1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };

async function server(fail = 0) {
  let left = fail;
  const srv = await fakeServer(({ path }) => {
    if (path === `${CTX}/me`) return { json: ME };
    if (path !== `${CTX}/send`) return undefined;
    if (left-- > 0) return { status: 502, json: { error: "网关超时" } };
    return { json: { seq: 4520, ts: 1 } };
  });
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir, cids: () => srv.reqs.filter((r) => r.path === `${CTX}/send`).map((r) => r.body.cid) };
}

test("ctx send 每次调用自动带一个新的 cid", async () => {
  const { srv, dir, cids } = await server();
  try {
    for (let i = 0; i < 2; i++) assert.equal((await run(dir, srv.base, ["ctx", "send", "g1", "好的"])).code, 0);
    const [a, b] = cids();
    assert.ok(typeof a === "string" && a.length > 0 && a.length <= 128, String(a));
    assert.notEqual(a, b);
  } finally {
    await srv.close();
  }
});

test("ctx send 服务端 5xx 重试时沿用同一个 cid", async () => {
  const { srv, dir, cids } = await server(1);
  try {
    const r = await run(dir, srv.base, ["ctx", "send", "g1", "好的"]);
    assert.equal(r.code, 0, r.stderr);
    const all = cids();
    assert.equal(all.length, 2);
    assert.ok(all[0], "要带 cid");
    assert.equal(all[0], all[1]);
  } finally {
    await srv.close();
  }
});

test("ctx send --cid 显式指定, 不合法的报错不发", async () => {
  const { srv, dir, cids } = await server();
  try {
    assert.equal((await run(dir, srv.base, ["ctx", "send", "g1", "好的", "--cid", "job-7"])).code, 0);
    assert.equal((await run(dir, srv.base, ["ctx", "send", "g1", "好的", "--cid", "x".repeat(129)])).code, 1);
    assert.deepEqual(cids(), ["job-7"]);
  } finally {
    await srv.close();
  }
});
