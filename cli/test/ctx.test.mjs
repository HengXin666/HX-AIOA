// hxaioa ctx (#266): 外接令牌的登录, 查询参数, 监听游标与 gap, 回帖
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const TOKEN = "hxc_test";
const ME = { id: "ctx_ab12", name: "Codex", issuer: "恒心", scope: { kind: "project", id: "j:p1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
const PACKET = { seq: 4512, room: "g1", roomName: "后端开发", text: "# 后端开发 · 2026-12-04\n#4512 01:02 恒心: @Codex 你来看看" };
const ctxFile = (dir) => join(dir, "ctx.json");

async function logged(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)));
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, TOKEN]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

test("ctx login: 校验令牌, 按档存服务地址与令牌, 游标从 head 开始, 不碰群 Agent 配置", async () => {
  const { srv, dir } = await logged(() => undefined);
  try {
    assert.equal(srv.reqs[0].headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(srv.reqs[0].query.format, undefined);
    const c = readJsonFile(ctxFile(dir));
    assert.deepEqual(c.profiles.default, { server: srv.base, token: TOKEN, id: "ctx_ab12", name: "Codex", cursor: 4500 });
    assert.equal(statSync(ctxFile(dir)).mode & 0o777, 0o600);
    assert.deepEqual(readJsonFile(join(dir, "config.json")), {});
    const me = await run(dir, srv.base, ["ctx", "me"]);
    assert.match(me.stdout, /^Codex \(ctx_ab12, 恒心 颁发\) 范围 project j:p1 权限 read,listen,send .* head #4500/);
    const other = await run(dir, srv.base, ["ctx", "me", "--profile", "b"]);
    assert.equal(other.code, 1);
    assert.match(other.stderr, /hxaioa ctx login/);
  } finally {
    await srv.close();
  }
});

test("ctx read / thread / bundle / search / rooms: 默认 format=text 原样打印, --json 透传", async () => {
  const { srv, dir } = await logged(({ path }) => {
    if (path === `${CTX}/messages`) return { json: { room: "g1", head: 4515, text: "#4510 00:59 小明: 帮我看下", more: { before: 4400 } } };
    if (path.startsWith(`${CTX}/thread/`) || path.startsWith(`${CTX}/bundle/`)) return { json: { seq: 4512, text: "线程文本" } };
    if (path === `${CTX}/search`) return { json: { text: "搜到的", scanned: 5000, truncated: true } };
    if (path === `${CTX}/rooms`) return { json: { rooms: [], text: "g1 后端开发" } };
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "read", "g1", "--around", "4512", "--before", "5", "--after", "3"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "#4510 00:59 小明: 帮我看下\n");
    assert.match(r.stderr, /--around 4400 --before/);
    assert.deepEqual(srv.reqs.at(-1).query, { room: "g1", anchor: "4512", before: "5", after: "3", format: "text" });

    await run(dir, srv.base, ["ctx", "thread", "#4512", "--around", "8"]);
    assert.equal(srv.reqs.at(-1).path, `${CTX}/thread/4512`);
    assert.deepEqual(srv.reqs.at(-1).query, { around: "8", format: "text" });

    const b = await run(dir, srv.base, ["ctx", "bundle", "4514", "--json"]);
    assert.equal(srv.reqs.at(-1).query.format, "json");
    assert.equal(JSON.parse(b.stdout).seq, 4512);

    const s = await run(dir, srv.base, ["ctx", "search", "CI -挂了", "--room", "g1,-g2", "--from", "小明", "--after", "2026-12-01", "--has", "file"]);
    assert.equal(s.stdout, "搜到的\n");
    assert.match(s.stderr, /扫描到上限/);
    assert.deepEqual(srv.reqs.at(-1).query, { q: "CI -挂了", room: "g1,-g2", from: "小明", has: "file", after: "2026-12-01", format: "text" });

    assert.equal((await run(dir, srv.base, ["ctx", "rooms"])).stdout, "g1 后端开发\n");
    assert.equal((await run(dir, srv.base, ["ctx", "thread", "abc"])).code, 1);
  } finally {
    await srv.close();
  }
});

test("ctx listen: 空等推进游标, 触发后打印触发包并记下新游标; gap 时先打印提醒", async () => {
  let n = 0;
  const { srv, dir } = await logged(({ path, query }) => {
    if (path !== `${CTX}/listen`) return undefined;
    n++;
    if (n === 1) return { json: { cursor: 4505, triggers: [], gap: true } };
    return { json: { cursor: 4513, triggers: [PACKET] } };
  });
  try {
    const l = await run(dir, srv.base, ["ctx", "listen", "--wait", "1"]);
    assert.equal(l.code, 0, l.stderr);
    const qs = srv.reqs.filter((r) => r.path === `${CTX}/listen`).map((r) => r.query);
    assert.deepEqual(qs, [{ cursor: "4500", wait: "1", format: "text" }, { cursor: "4505", wait: "1", format: "text" }]);
    assert.match(l.stderr, /离线期间消息太多/);
    assert.match(l.stdout, /^注意: 离线期间.*\n\n# 后端开发 · 2026-12-04\n#4512 01:02 恒心: @Codex 你来看看\n/);
    assert.equal(readJsonFile(ctxFile(dir)).profiles.default.cursor, 4513);
  } finally {
    await srv.close();
  }
});

test("ctx listen --exec: 触发包走 stdin, 退出码跟命令; --timeout 到了退出 2 且游标前进", async () => {
  let fire = true;
  const { srv, dir } = await logged(({ path }) => {
    if (path !== `${CTX}/listen`) return undefined;
    if (fire) return { json: { cursor: 4513, triggers: [PACKET] } };
    return { json: { cursor: 4514, triggers: [] } };
  });
  try {
    const cmd = `node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{process.stdout.write('got '+process.env.AIOA_CTX_SEQ+' '+process.env.AIOA_CTX_ROOM+' '+s.split('\\n')[1]);process.exit(5)})"`;
    const e = await run(dir, srv.base, ["ctx", "listen", "--exec", cmd]);
    assert.equal(e.code, 5, e.stderr);
    assert.equal(e.stdout, "got 4512 g1 #4512 01:02 恒心: @Codex 你来看看");
    assert.equal(readJsonFile(ctxFile(dir)).profiles.default.cursor, 4513);

    fire = false;
    const t = await run(dir, srv.base, ["ctx", "listen", "--timeout", "1", "--wait", "1"]);
    assert.equal(t.code, 2, t.stderr);
    assert.equal(t.stdout, "");
    assert.equal(readJsonFile(ctxFile(dir)).profiles.default.cursor, 4514);
  } finally {
    await srv.close();
  }
});

test("ctx send: 请求体 {room, text, reply}; 环境变量令牌优先", async () => {
  const srv = await fakeServer(({ path }) => (path === `${CTX}/send` ? { json: { seq: 4516, ts: 1 } } : undefined));
  const env = { AIOA_CTX_SERVER: srv.base, AIOA_CTX_TOKEN: "hxc_env" };
  try {
    const s = await run(home(), srv.base, ["ctx", "send", "g1", "看过了, 是缓存键写错", "--reply", "4512"], env);
    assert.equal(s.code, 0, s.stderr);
    assert.equal(s.stdout, "已发送 #4516 (引用 #4512)\n");
    const q = srv.reqs[0];
    assert.equal(q.method, "POST");
    assert.equal(q.headers.authorization, "Bearer hxc_env");
    assert.deepEqual(q.body, { room: "g1", text: "看过了, 是缓存键写错", reply: 4512 });
  } finally {
    await srv.close();
  }
});
