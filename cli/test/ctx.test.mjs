// hxaioa ctx (#266): 外接令牌的登录, 查询参数, 监听游标与 gap, 回帖
import assert from "node:assert/strict";
import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const TOKEN = "hxc_test";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "project", id: "j:p1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
const PACKET_TEXT = "# 后端开发 · 2026-12-04\n#4512 01:02 恒心: @Codex 你来看看";
const msg = (seq, text) => ({ seq, ts: 1, room: "g1", from: "u:1", name: "恒心", kind: "text", text });
const PACKET = { trigger: msg(4512, "@Codex 你来看看"), chain: [], context: [msg(4510, "前文")], cursor: 4512 };
const textRes = (text, cursor, extra = {}) => ({ text, headers: { "X-Ctx-Cursor": String(cursor), ...extra } });
const ctxFile = (dir) => join(dir, "ctx.json");

async function logged(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)));
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, TOKEN]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

// cid 每次随机 (#332), 见 ctx-cid.test.mjs
const noCid = ({ cid, ...rest }) => (assert.ok(cid), rest);

test("ctx login: 校验令牌, 按档存服务地址与令牌, 游标从 head 开始, 不碰群密钥配置", async () => {
  const { srv, dir } = await logged(() => undefined);
  try {
    assert.equal(srv.reqs[0].headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(srv.reqs[0].query.format, undefined);
    const c = readJsonFile(ctxFile(dir));
    assert.deepEqual(c.profiles.default, { server: srv.base, token: TOKEN, id: "ctx_ab12", name: "Codex" }, "ctx.json 只存登录 (#30999)");
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.cursor, 4500);
    assert.equal(statSync(ctxFile(dir)).mode & 0o777, 0o600);
    assert.deepEqual(readJsonFile(join(dir, "config.json")), {});
    const me = await run(dir, srv.base, ["ctx", "me"]);
    assert.equal(srv.reqs.at(-1).query.format, undefined);
    assert.match(me.stdout, /^Codex \(ctx_ab12\) 范围 project j:p1 权限 read,listen,send .* head #4500/);
    const other = await run(dir, srv.base, ["ctx", "me", "--profile", "b"]);
    assert.equal(other.code, 1);
    assert.match(other.stderr, /hxaioa ctx login/);
  } finally {
    await srv.close();
  }
});

test("ctx login 重登同一把令牌 (#659): 游标留在上次的位置; 换令牌从 head 开始", async () => {
  const { srv, dir } = await logged(() => undefined);
  try {
    const st = join(dir, "ctx-state.json");
    const c = readJsonFile(st);
    c.profiles.default.cursor = 4300;
    writeFileSync(st, JSON.stringify(c));
    const again = await run(dir, srv.base, ["ctx", "login", srv.base, TOKEN]);
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stdout, /已登录过, 沿用.*\n.*监听从 #4300 之后开始/s);
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.cursor, 4300);
    const other = await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_other"]);
    assert.equal(other.code, 0, other.stderr);
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.cursor, 4500);
  } finally {
    await srv.close();
  }
});

test("ctx read / thread / bundle / search / rooms: 默认 format=text 原样打印, --json 透传", async () => {
  const { srv, dir } = await logged(({ path }) => {
    if (path === `${CTX}/messages`) return textRes("#4510 00:59 小明: 帮我看下", 4400);
    if (path.startsWith(`${CTX}/thread/`)) return { text: "线程文本" };
    if (path.startsWith(`${CTX}/bundle/`)) return { json: { seq: 4514, count: 0, messages: [] } };
    if (path === `${CTX}/search`) return { text: "搜到的" };
    if (path === `${CTX}/rooms`) return { text: "g1 后端开发 (5 人)" };
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "read", "g1", "--around", "4512", "--before", "5", "--after", "3"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "#4510 00:59 小明: 帮我看下\n");
    assert.match(r.stderr, /ctx read g1 --around 4400 --before 50/);
    assert.deepEqual(srv.reqs.at(-1).query, { room: "g1", anchor: "4512", before: "5", after: "3", max_chars: "0", format: "text" });

    // 默认全文 (#872), --max-chars n 才截
    await run(dir, srv.base, ["ctx", "read", "g1", "--max-chars", "300"]);
    assert.equal(srv.reqs.at(-1).query.max_chars, "300");
    assert.equal((await run(dir, srv.base, ["ctx", "read", "g1", "--max-chars", "-3"])).code, 1);

    await run(dir, srv.base, ["ctx", "thread", "#4512", "--around", "8"]);
    assert.equal(srv.reqs.at(-1).path, `${CTX}/thread/4512`);
    assert.deepEqual(srv.reqs.at(-1).query, { around: "8", max_chars: "0", format: "text" });

    const b = await run(dir, srv.base, ["ctx", "bundle", "4514", "--json"]);
    assert.equal(srv.reqs.at(-1).query.format, "json");
    assert.equal(JSON.parse(b.stdout).seq, 4514);

    const s = await run(dir, srv.base, ["ctx", "search", "CI -挂了", "--room", "g1,-g2", "--from", "小明", "--after", "2026-12-01", "--has", "file"]);
    assert.equal(s.stdout, "搜到的\n");
        assert.deepEqual(srv.reqs.at(-1).query, { q: "CI -挂了", room: "g1,-g2", from: "小明", has: "file", after: "2026-12-01", max_chars: "0", format: "text" });

    assert.equal((await run(dir, srv.base, ["ctx", "rooms"])).stdout, "g1 后端开发 (5 人)\n");
    assert.equal((await run(dir, srv.base, ["ctx", "thread", "abc"])).code, 1);
  } finally {
    await srv.close();
  }
});

test("ctx listen: 204 空等推进游标 (头里), 触发后打印触发包并记下新游标; gap 时先打印提醒", async () => {
  let n = 0;
  const { srv, dir } = await logged(({ path }) => {
    if (path !== `${CTX}/listen`) return undefined;
    n++;
    if (n === 1) return { status: 204, ...textRes("", 4505, { "X-Ctx-Gap": "1" }) };
    return textRes(PACKET_TEXT, 4512);
  });
  try {
    const l = await run(dir, srv.base, ["ctx", "listen", "--wait", "1"]);
    assert.equal(l.code, 0, l.stderr);
    const qs = srv.reqs.filter((r) => r.method === "GET" && r.path === `${CTX}/listen`).map((r) => r.query);
    assert.deepEqual(qs, [{ cursor: "4500", wait: "1", format: "text" }, { cursor: "4505", wait: "1", format: "text" }]);
    assert.match(l.stderr, /离线期间消息太多/);
    assert.match(l.stdout, /^注意: 离线期间.*\n\n# 后端开发 · 2026-12-04\n#4512 01:02 恒心: @Codex 你来看看\n/);
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.cursor, 4512);
  } finally {
    await srv.close();
  }
});

test("ctx listen --json --exec: 触发包 JSON 走 stdin, 退出码跟命令且失败不推进游标; --timeout 到了退出 2 且游标前进", async () => {
  let fire = true;
  const { srv, dir } = await logged(({ path }) => {
    if (path !== `${CTX}/listen`) return undefined;
    if (fire) return { json: { ...PACKET, gap: true } };
    return { json: { idle: true, cursor: 4514 } };
  });
  try {
    const cmd = `node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);process.stdout.write('got '+process.env.AIOA_CTX_SEQ+' '+process.env.AIOA_CTX_ROOM+' '+j.trigger.text+' '+j.gap);process.exit(5)})"`;
    const e = await run(dir, srv.base, ["ctx", "listen", "--json", "--exec", cmd]);
    assert.equal(e.code, 5, e.stderr);
    assert.equal(e.stdout, "got 4512 g1 @Codex 你来看看 true");
    assert.match(e.stderr, /离线期间消息太多/);
    assert.match(e.stderr, /命令退出码 5, 游标不推进/);
    assert.equal(srv.reqs.filter((r) => r.method === "GET").at(-1).query.format, "json");
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.cursor, 4500);

    fire = false;
    const t = await run(dir, srv.base, ["ctx", "listen", "--json", "--timeout", "1", "--wait", "1"]);
    assert.equal(t.code, 2, t.stderr);
    assert.equal(t.stdout, "");
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.cursor, 4514);
  } finally {
    await srv.close();
  }
});

test("ctx listen --exec (text): 群 id 取 X-Ctx-Room 头给 AIOA_CTX_ROOM, 成功才推进游标", async () => {
  const { srv, dir } = await logged(({ path }) => (path === `${CTX}/listen` ? textRes(PACKET_TEXT, 4512, { "X-Ctx-Room": "g1" }) : undefined));
  try {
    const cmd = `node -e "process.stdout.write(process.env.AIOA_CTX_SEQ+' '+process.env.AIOA_CTX_ROOM)"`;
    const e = await run(dir, srv.base, ["ctx", "listen", "--exec", cmd]);
    assert.equal(e.code, 0, e.stderr);
    assert.equal(e.stdout, "4512 g1");
    assert.equal(readJsonFile(join(dir, "ctx-state.json")).profiles.default.cursor, 4512);
  } finally {
    await srv.close();
  }
});

test("ctx send: 正文手写 @ 认出的人回显出来 (#1781)", async () => {
  const srv = await fakeServer(({ path }) => (path === `${CTX}/send` ? { json: { seq: 4520, ts: 1, at: ["Heng_Xin"] } } : undefined));
  const env = { AIOA_CTX_SERVER: srv.base, AIOA_CTX_TOKEN: "hxc_env" };
  try {
    const s = await run(home(), srv.base, ["ctx", "send", "g1", "@Heng_Xin做完了"], env);
    assert.equal(s.code, 0, s.stderr);
    assert.equal(s.stdout, "已发送 #4520 正文认出 @Heng_Xin\n");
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
    assert.deepEqual(noCid(q.body), { room: "g1", text: "看过了, 是缓存键写错", reply: 4512 });
    const m = await run(home(), srv.base, ["ctx", "send", "g1", "交给你", "--mention", "ctx:ctx_cd34,u_x", "--mention", "ctx_ef56", "--mention", "u_x"], env);
    assert.equal(m.code, 0, m.stderr);
    assert.equal(m.stdout, "已发送 #4516 @ ctx:ctx_cd34 u_x ctx:ctx_ef56\n");
    assert.deepEqual(noCid(srv.reqs[1].body), { room: "g1", text: "交给你", mentions: ["ctx:ctx_cd34", "u_x", "ctx:ctx_ef56"] });
    const bad = await run(home(), srv.base, ["ctx", "send", "g1", "x", "--mention", "ctx:"], env);
    assert.equal(bad.code, 1);
    assert.equal(srv.reqs.length, 2);
  } finally {
    await srv.close();
  }
});
