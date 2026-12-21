import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxUpdate, ERR_CTX_401, ERR_CTX_NO_CLI } from "../src/ctx-update.mjs";
import { VERSION } from "../src/http.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

// hxaioa update 的外接令牌路径 (#973): 没有群密钥, 版本读 ctx/me 的 cli, 只装 cli-v<版本>
const CTX = "/api/v1/ctx";
const TOKEN = "hxc_test";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "g1" }, perms: ["read"], triggers: ["mention"], expires: 1_800_000_000_000, head: 10 };
// run() 默认带群密钥环境变量, 外接令牌 Agent 没有它们
const NO_GROUP = { AIOA_SERVER: "", AIOA_KEY: "" };

async function ctxAgent(meOf) {
  let state = { status: 200, json: ME };
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? state : undefined));
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, TOKEN], NO_GROUP);
  assert.equal(l.code, 0, l.stderr);
  state = meOf();
  return { srv, dir, set: (s) => (state = s) };
}

test("只有外接令牌: update --check 读 ctx/me 的 cli 列出来源, 不碰群密钥接口", async () => {
  const { srv, dir } = await ctxAgent(() => ({ json: { ...ME, cli: "9.9.9" } }));
  try {
    const c = await run(dir, srv.base, ["update", "--check"], NO_GROUP);
    assert.equal(c.code, 0, c.stderr);
    assert.equal(c.stdout.trim(), `hxaioa ${VERSION} -> 9.9.9: GitHub release cli-v9.9.9, 装时校验 sha256`);
    assert.equal(srv.reqs.filter((q) => q.path.startsWith("/api/v1/chat-agent")).length, 0, "不走群密钥的 next");
    assert.equal(srv.reqs.at(-1).headers.authorization, `Bearer ${TOKEN}`);
    const u = await run(dir, srv.base, ["update"], NO_GROUP);
    assert.equal(u.code, 0, u.stderr);
    assert.match(u.stdout, /从源码运行, 没有替换成 9\.9\.9/);
    assert.equal(srv.reqs.filter((q) => q.method === "POST").length, 0, "外接令牌路径不在群里发消息");
  } finally {
    await srv.close();
  }
});

test("只有外接令牌: 已是最新, 401 / 403 / 服务端没给版本 都写清原因退出 1", async () => {
  const { srv, dir, set } = await ctxAgent(() => ({ json: { ...ME, cli: VERSION } }));
  try {
    const same = await run(dir, srv.base, ["update"], NO_GROUP);
    assert.equal(same.code, 0, same.stderr);
    assert.match(same.stdout, new RegExp(`^已是最新: hxaioa ${VERSION.replace(/\./g, "\\.")}`));
    set({ status: 401, json: { error: "令牌无效" } });
    const r401 = await run(dir, srv.base, ["update", "--check"], NO_GROUP);
    assert.equal(r401.code, 1);
    assert.equal(r401.stderr.trim(), ERR_CTX_401);
    set({ status: 403, json: { error: "外接令牌没有这个权限" } });
    const r403 = await run(dir, srv.base, ["update"], NO_GROUP);
    assert.equal(r403.code, 1);
    assert.match(r403.stderr, /没有读自己信息的权限 \(403\).*外接令牌没有这个权限/);
    set({ json: ME });
    const old = await run(dir, srv.base, ["update"], NO_GROUP);
    assert.equal(old.code, 1);
    assert.equal(old.stderr.trim(), ERR_CTX_NO_CLI);
  } finally {
    await srv.close();
  }
});

test("两种登录都没有: 说清两条路", async () => {
  const r = await run(home(), "", ["update"], NO_GROUP);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /hxaioa login .*hxaioa ctx login/);
});

test("ctxUpdate 换命令行: 交给 selfInstall (校验在那里), 失败原样抛出不吞", async () => {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: { ...ME, cli: "0.9.9" } } : undefined));
  const p = { server: srv.base, key: TOKEN };
  const lines = [];
  try {
    const calls = [];
    const code = await ctxUpdate(p, {}, (l) => lines.push(l), { install: async (v, t, o) => (calls.push([v, t, o.current]), v), self: "/opt/hxaioa", current: "0.9.5" });
    assert.equal(code, 0);
    assert.deepEqual(calls, [["0.9.9", "/opt/hxaioa", "0.9.5"]]);
    assert.match(lines[0], /^hxaioa 已换成 0\.9\.9 \(GitHub release cli-v0\.9\.9, sha256 已校验\)/);
    await assert.rejects(ctxUpdate(p, {}, () => {}, { install: async () => { throw new Error("cli-v0.9.9 的 hxaioa.mjs sha256 对不上"); }, self: "/opt/hxaioa", current: "0.9.5" }), /sha256 对不上/);
    assert.equal(await ctxUpdate(p, {}, () => {}, { install: async () => assert.fail("不降级"), self: "/opt/hxaioa", current: "1.0.0" }), 0);
  } finally {
    await srv.close();
  }
});
