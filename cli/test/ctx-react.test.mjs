// hxaioa ctx react / reactions (#999 片3): 假服务端测 贴, 取消, 查谁贴了; 失败, 未授权, 空, 没连上
import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../src/http.mjs";
import { pathReact, react, reactRows, reactText } from "../src/ctx-react.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "g1" }, perms: ["read", "send"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const U = (id, name) => ({ id, name });
const LIST = [
  { emoji: "👍", users: [U("u1", "主人"), U("ctx:ctx_ab12", "Codex")] },
  { emoji: "🎉", users: [U("u2", "小明")] },
];

async function logged(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("react: 默认贴 👍 表述收到, 打印这条现在谁贴了 (自己写成 我); 带令牌", async () => {
  const { srv, dir } = await logged((r) => (r.path === pathReact(42) && r.method === "PUT" ? { json: { seq: 42, reactions: LIST } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "react", "#42"]);
    assert.equal(r.code, 0, r.stderr);
    const req = srv.reqs.at(-1);
    assert.deepEqual(req.body, { emoji: "👍" });
    assert.equal(req.headers.authorization, "Bearer hxc_t");
    assert.equal(req.path, "/api/v1/ctx/events/seq/42/reactions");
    assert.equal(r.stdout, "已给 #42 贴 👍\n#42 的表情:\n👍 2  主人, 我\n🎉 1  小明\n");
  } finally {
    await srv.close();
  }
});

test("react --off: 走 DELETE 带 ?emoji=; --json 原样", async () => {
  const { srv, dir } = await logged((r) => (r.path === pathReact(42) && r.method === "DELETE" ? { json: { seq: 42, reactions: LIST.slice(1) } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "react", "42", "👍", "--off"]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(srv.reqs.at(-1).query, { emoji: "👍" });
    assert.match(r.stdout, /^已取消 #42 上的 👍\n#42 的表情:\n🎉 1 {2}小明\n$/);
    const j = await run(dir, srv.base, ["ctx", "react", "42", "🎉", "--off", "--json"]);
    assert.deepEqual(JSON.parse(j.stdout), { seq: 42, reactions: LIST.slice(1) });
  } finally {
    await srv.close();
  }
});

test("reactions: 查谁贴了; 没人贴 (空) 直说; 人多写 等 n 人", async () => {
  const many = Array.from({ length: 12 }, (_, i) => U(`x${i}`, `人${i}`));
  let body = { seq: 7, reactions: [{ emoji: "❤️", users: many }] };
  const { srv, dir } = await logged((r) => (r.path === pathReact(7) && r.method === "GET" ? { json: body } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "reactions", "7"]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(srv.reqs.at(-1).query, {});
    assert.match(r.stdout, /❤️ 12 {2}人0, .*人9 等 12 人\n$/);
    body = { seq: 7, reactions: [] };
    assert.equal((await run(dir, srv.base, ["ctx", "reactions", "7"])).stdout, "#7 还没有人贴表情\n");
    body = {};
    assert.equal((await run(dir, srv.base, ["ctx", "reactions", "7"])).stdout, "#7 还没有人贴表情\n");
  } finally {
    await srv.close();
  }
});

test("失败: 服务端拒绝 (403 没 send 权限) 退出 1 并带原因; 401 令牌失效同样报出", async () => {
  let status = 403;
  const { srv, dir } = await logged((r) => (r.path === pathReact(42) ? { status, json: { error: status === 403 ? "令牌没有 send 权限" : "令牌已失效" } } : undefined));
  try {
    const r = await run(dir, srv.base, ["ctx", "react", "42"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /403 令牌没有 send 权限/);
    status = 401;
    const u = await run(dir, srv.base, ["ctx", "reactions", "42"]);
    assert.equal(u.code, 1);
    assert.match(u.stderr, /401 令牌已失效/);
  } finally {
    await srv.close();
  }
});

test("未登录 / 参数不全: 不发请求, 提示用法", async () => {
  const srv = await fakeServer(() => undefined);
  try {
    const dir = home();
    const r = await run(dir, srv.base, ["ctx", "react", "42"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /还没登录/);
    assert.equal(srv.reqs.length, 0);
    const { srv: s2, dir: d2 } = await logged(() => undefined);
    try {
      const n = s2.reqs.length;
      const bad = await run(d2, s2.base, ["ctx", "react", "abc"]);
      assert.equal(bad.code, 1);
      assert.match(bad.stderr, /缺少消息 seq/);
      assert.equal(s2.reqs.length, n);
    } finally {
      await s2.close();
    }
  } finally {
    await srv.close();
  }
});

test("没连上: call 报网络错时原样抛出, 不吞", async () => {
  const call = async () => {
    throw new ApiError(0, "连不上服务端: fetch failed", { network: true });
  };
  await assert.rejects(react(call, {}, {}, ["5"], "ctx_x"), (e) => e instanceof ApiError && e.data?.network === true);
});

test("纯函数: 脏数据丢掉, 名字缺了用 id, 自己按 ctx:<id> 也认", () => {
  assert.deepEqual(reactRows(null), []);
  assert.deepEqual(reactRows([{ emoji: "", users: [U("a", "A")] }, { emoji: "👀", users: [] }, { emoji: "👍", users: [{ id: "u9" }, 3] }]), [{ emoji: "👍", users: [{ id: "u9", name: "u9" }] }]);
  assert.equal(reactText(3, [{ emoji: "👍", users: [U("ctx:ctx_x", "Codex")] }], "ctx_x"), "#3 的表情:\n👍 1  我");
});
