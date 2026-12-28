// #30999: 游标与登录分文件存 (监听写游标不再碰 ctx.json); 令牌被别的进程 (旧版 CLI) 冲掉时监听自检写回
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const TOKEN = "hxc_test";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", id: "g1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
const PACKET_TEXT = "cursor=4512\n## 触发\n#4512 01:02 恒心: @Codex 你来看看";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function setup(beforeTrigger = async () => {}) {
  let dir;
  const srv = await fakeServer(async (r) => {
    if (r.path === `${CTX}/me`) return { json: ME };
    if (r.path === `${CTX}/listen`) {
      await beforeTrigger(dir);
      return { text: PACKET_TEXT, headers: { "X-Ctx-Cursor": "4512", "X-Ctx-Room": "g1" } };
    }
    if (r.path === `${CTX}/send`) return { json: { seq: 4513 } };
    return undefined;
  });
  dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, TOKEN], { HXAIOA_RELAY: "0" });
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

test("监听写游标只写 ctx-state.json, ctx.json 一个字节都不动, 登录后照样能发消息", async () => {
  const { srv, dir } = await setup();
  try {
    const file = join(dir, "ctx.json");
    const before = readFileSync(file, "utf8");
    assert.equal(readJsonFile(file).profiles.default.cursor, undefined, "登录不再把游标写进 ctx.json");
    const l = await run(dir, srv.base, ["ctx", "listen", "--poll"], { HXAIOA_RELAY: "0" });
    assert.equal(l.code, 0, l.stderr);
    assert.equal(readFileSync(file, "utf8"), before);
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.cursor, 4512);
    const s = await run(dir, srv.base, ["ctx", "send", "g1", "写游标后还能发"], { HXAIOA_RELAY: "0" });
    assert.equal(s.code, 0, s.stderr);
    assert.equal(srv.reqs.filter((r) => r.path === `${CTX}/send`).at(-1).headers.authorization, `Bearer ${TOKEN}`);
  } finally {
    await srv.close();
  }
});

test("旧版 ctx.json 里的游标照读: 没有 ctx-state.json 时从 ctx.json 的 cursor 接着收", async () => {
  const { srv, dir } = await setup();
  try {
    writeFileSync(join(dir, "ctx.json"), JSON.stringify({ profiles: { default: { server: srv.base, token: TOKEN, cursor: 4300 } } }));
    writeFileSync(join(dir, "ctx-state.json"), "{}");
    const l = await run(dir, srv.base, ["ctx", "listen", "--poll"], { HXAIOA_RELAY: "0" });
    assert.equal(l.code, 0, l.stderr);
    assert.equal(srv.reqs.filter((r) => r.path === `${CTX}/listen`).at(-1).query.cursor, "4300");
  } finally {
    await srv.close();
  }
});

test("自检: 监听等待期间令牌被旧版 CLI 整份写回冲掉, 交出触发后写回令牌; done 清成空串的不写回", async () => {
  let clobber = (dir) => writeFileSync(join(dir, "ctx.json"), JSON.stringify({ profiles: { default: { server: "x", cursor: 1 } } }));
  const { srv, dir } = await setup(async (d) => {
    clobber?.(d);
    await sleep(10);
  });
  try {
    const l = await run(dir, srv.base, ["ctx", "listen", "--poll"], { HXAIOA_RELAY: "0" });
    assert.equal(l.code, 0, l.stderr);
    assert.match(l.stderr, /自检 \(#30999\)/);
    assert.equal(readJsonFile(join(dir, "ctx.json")).profiles.default.token, TOKEN);
    clobber = (d) => writeFileSync(join(d, "ctx.json"), JSON.stringify({ profiles: { default: { server: srv.base, token: "" } } }));
    const again = await run(dir, srv.base, ["ctx", "listen", "--poll"], { HXAIOA_RELAY: "0" });
    assert.equal(again.code, 0, again.stderr);
    assert.equal(readJsonFile(join(dir, "ctx.json")).profiles.default.token, "", "主动 done 的不复活");
  } finally {
    await srv.close();
  }
});

test("令牌被冲掉后再跑命令: 报明是被冲掉了与怎么重登, 不是笼统的还没登录", async () => {
  const { srv, dir } = await setup();
  try {
    writeFileSync(join(dir, "ctx.json"), JSON.stringify({ profiles: { default: { server: srv.base, cursor: 1 } } }));
    const r = await run(dir, srv.base, ["ctx", "me"], { HXAIOA_RELAY: "0" });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /像是被别的进程冲掉了/);
  } finally {
    await srv.close();
  }
});
