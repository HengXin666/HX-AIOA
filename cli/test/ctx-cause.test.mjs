// hxaioa ctx send 的 cause (#330): 带上触发它的那条 seq, 服务端按因果算机器人接力深度
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "project", id: "j:p1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
const PACKET_TEXT = "# 后端开发\n#4512 01:02 恒心: @Codex 你来看看";

function server() {
  return fakeServer(({ path }) => {
    if (path === `${CTX}/me`) return { json: ME };
    if (path === `${CTX}/listen`) return { text: PACKET_TEXT, headers: { "X-Ctx-Cursor": "4512", "X-Ctx-Room": "g1" } };
    if (path === `${CTX}/send`) return { json: { seq: 4520, ts: 1 } };
  });
}
// cid 每次随机 (#332), 这里只比其余字段
const sends = (srv) => srv.reqs.filter((r) => r.path === `${CTX}/send`).map(({ body: { cid, ...rest } }) => rest);

test("ctx send: --exec 里自动带 AIOA_CTX_SEQ 作 cause, --cause 显式优先", async () => {
  const srv = await server();
  const dir = home();
  try {
    assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
    const e = await run(dir, srv.base, ["ctx", "send", "g1", "好的"], { AIOA_CTX_SEQ: "4512" });
    assert.equal(e.code, 0, e.stderr);
    const c = await run(dir, srv.base, ["ctx", "send", "g1", "好的", "--cause", "4400"], { AIOA_CTX_SEQ: "4512" });
    assert.equal(c.code, 0, c.stderr);
    assert.deepEqual(sends(srv), [{ room: "g1", text: "好的", cause: 4512 }, { room: "g1", text: "好的", cause: 4400 }]);
    assert.equal((await run(dir, srv.base, ["ctx", "send", "g1", "x", "--cause", "abc"])).code, 1);
  } finally {
    await srv.close();
  }
});

test("ctx send: 不在 --exec 里时用上一次 listen 交出的触发作 cause; 没 listen 过不带", async () => {
  const srv = await server();
  const dir = home();
  try {
    assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
    assert.equal((await run(dir, srv.base, ["ctx", "send", "g1", "先说一句"], { AIOA_CTX_SEQ: "" })).code, 0);
    const l = await run(dir, srv.base, ["ctx", "listen", "--poll", "--wait", "1"]);
    assert.equal(l.code, 0, l.stderr);
    assert.equal((await run(dir, srv.base, ["ctx", "send", "g1", "看过了"], { AIOA_CTX_SEQ: "" })).code, 0);
    assert.deepEqual(sends(srv), [{ room: "g1", text: "先说一句" }, { room: "g1", text: "看过了", cause: 4512 }]);
  } finally {
    await srv.close();
  }
});
