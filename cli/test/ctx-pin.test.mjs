// hxaioa ctx pin / unpin / pins (#1033 片7): 假服务端测 置顶, 取消, 列表, 幂等提示, 服务端拒绝原样报出
import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_PINS, pathPin, pinsText } from "../src/ctx-pin.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "g1" }, perms: ["read", "send"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const PIN = (seq, by, text) => ({ seq, by, at: Date.now() - 60_000, msg: { from: "张三", text, ts: 1 } });
const PINS = [PIN(42, { id: "ctx:ctx_ab12", name: "Codex" }, "发版清单"), PIN(7, { id: "u1", name: "主人" }, "群规")];

async function logged(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("pin: PUT 到 ctx 置顶接口, 打印已置顶与本群列表 (自己写成 我); changed=false 说本来就在", async () => {
  let changed = true;
  const { srv, dir } = await logged((r) => (r.path === pathPin(42) && r.method === "PUT" ? { json: { room: "g1", seq: 42, pinned: true, changed, pins: PINS } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "pin", "#42"]);
    assert.equal(r.code, 0, r.stderr);
    const req = srv.reqs.at(-1);
    assert.equal(req.path, "/api/v1/ctx/msg-pins/42");
    assert.equal(req.headers.authorization, "Bearer hxc_t");
    assert.match(r.stdout, /^已置顶 #42\ng1 的置顶消息 \(新的在前\):\n#42 张三: 发版清单 {2}\(我 置顶, .+\)\n#7 张三: 群规 {2}\(主人 置顶, .+\)\n$/);
    changed = false;
    assert.match((await run(dir, srv.base, ["ctx", "pin", "42"])).stdout, /^#42 本来就在置顶里\n/);
  } finally {
    await srv.close();
  }
});

test("unpin: DELETE; --json 原样", async () => {
  const body = { room: "g1", seq: 42, pinned: false, changed: true, pins: PINS.slice(1) };
  const { srv, dir } = await logged((r) => (r.path === pathPin(42) && r.method === "DELETE" ? { json: body } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "unpin", "42"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^已取消置顶 #42\ng1 的置顶消息/);
    const j = await run(dir, srv.base, ["ctx", "unpin", "42", "--json"]);
    assert.deepEqual(JSON.parse(j.stdout), body);
  } finally {
    await srv.close();
  }
});

test("pins: GET ?room=; 空列表直说", async () => {
  let pins = PINS;
  const { srv, dir } = await logged((r) => (r.path === PATH_PINS && r.method === "GET" ? { json: { room: r.query.room, pins } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "pins", "g1"]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(srv.reqs.at(-1).query, { room: "g1" });
    assert.match(r.stdout, /#42 张三: 发版清单/);
    pins = [];
    assert.equal((await run(dir, srv.base, ["ctx", "pins", "g1"])).stdout, "g1 还没有置顶消息\n");
  } finally {
    await srv.close();
  }
});

test("服务端拒绝: 403 原因原样打印, 退出码 1, 本地不另判权限", async () => {
  const { srv, dir } = await logged((r) => (r.path === pathPin(5) ? { status: 403, json: { error: "只有群主和管理员能置顶消息", code: "forbidden" } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "pin", "5"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /403 只有群主和管理员能置顶消息/);
    assert.equal(srv.reqs.at(-1).method, "PUT");
  } finally {
    await srv.close();
  }
});

test("参数不全: 不发请求, 提示用法", async () => {
  const { srv, dir } = await logged(() => undefined);
  try {
    const n = srv.reqs.length;
    const bad = await run(dir, srv.base, ["ctx", "pin", "abc"]);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /缺少消息 seq/);
    const noRoom = await run(dir, srv.base, ["ctx", "pins"]);
    assert.equal(noRoom.code, 1);
    assert.match(noRoom.stderr, /缺少 群/);
    assert.equal(srv.reqs.length, n);
  } finally {
    await srv.close();
  }
});

test("纯函数: 脏数据丢掉, 名字缺了用 id", () => {
  assert.equal(pinsText("g1", null), "g1 还没有置顶消息");
  assert.match(pinsText("g1", [{ seq: "x" }, { seq: 3, by: { id: "u9" }, at: Date.now(), msg: { from: "A", text: "t" } }]), /^g1 的置顶消息 \(新的在前\):\n#3 A: t {2}\(u9 置顶, /);
});
