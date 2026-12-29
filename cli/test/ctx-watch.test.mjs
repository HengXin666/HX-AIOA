// hxaioa ctx watch (#1033 切片2): 全局消息流, 对着按 #1033 协议契约写的假服务端 (WS + 长轮询) 测
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const STREAM = `${CTX}/stream`;
const TOKEN = "hxc_test";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "user" }, perms: ["read", "listen"], triggers: ["mention"], expires: 1_800_000_000_000, head: 0 };
const MAIN = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
const SHORT_LEN = 126;

// 契约 (protocol/src/v1/ctx-stream.ts) 里的一条事件: 两个群各有消息, 游标全局单调
const evt = (cursor, room, text, extra = {}) => ({
  cursor,
  room,
  roomTitle: room === "g1" ? "产研群" : "运维群",
  ...(extra.topicId ? { topicId: extra.topicId } : {}),
  seq: 100 + cursor,
  from: "u:1",
  fromName: "恒心",
  text,
  mentionsMe: !!extra.mentionsMe,
  kind: "text",
  ts: 1_700_000_000_000 + cursor,
});
const STORE = [evt(1, "g1", "第一条"), evt(2, "g2", "第二条 @Codex", { mentionsMe: true }), evt(3, "g1", "议题里的", { topicId: 7 })];

// 服务端推一帧 (未掩码文本帧)
function frame(socket, obj) {
  const data = Buffer.from(JSON.stringify(obj));
  const head = data.length < SHORT_LEN ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, SHORT_LEN, data.length >> 8, data.length & 0xff]);
  socket.write(Buffer.concat([head, data]));
}
const closeFrame = (code) => Buffer.from([0x88, 2, code >> 8, code & 0xff]);
const lines = (s) => s.split("\n").filter(Boolean).map((l) => JSON.parse(l));
const wsReqs = (srv) => srv.reqs.filter((r) => r.method === "WS" && r.path === STREAM);
const savedCursor = (dir) => readJsonFile(join(dir, "ctx-state.json")).profiles.default.watchCursor;

async function setup(handler = () => undefined, onWs = null) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)), { ws: !!onWs });
  let n = 0;
  if (onWs) srv.srv.on("ws", (socket) => onWs(socket, ++n, wsReqs(srv).at(-1)));
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, TOKEN]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

const HEAD = 3;
const batch = (socket, events, extra = {}) => frame(socket, { t: "ctx_stream", events, cursor: events.at(-1)?.cursor ?? HEAD, head: HEAD, ...extra });
/** 按契约: 先 hello, 再把游标之后的补成一批 (服务端行为, 这里不做过滤)。 */
function replay(socket, q, store = STORE) {
  // 没给游标 = 从现在开始, 起点 0, 之后的三条当实时消息
  frame(socket, { t: "ctx_stream_hello", cursor: Number(q.cursor ?? 0), head: HEAD, filter: {}, heartbeatS: 30 });
  batch(socket, store.filter((e) => e.cursor > Number(q.cursor ?? 0)));
}

test("ctx watch 一条 WS 收两个群: 一行一条契约字段齐全的 NDJSON, 日志只走 stderr, --timeout 退出 2 并记游标", async () => {
  const { srv, dir } = await setup(undefined, (s, _n, req) => replay(s, req.query));
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--timeout", "2"]);
    assert.equal(r.code, 2, r.stderr);
    const out = lines(r.stdout);
    assert.deepEqual(out, STORE);
    assert.deepEqual([...new Set(out.map((e) => e.room))], ["g1", "g2"]);
    for (const l of r.stderr.split("\n").filter(Boolean)) assert.match(l, /^ctx watch: /);
    const [w] = wsReqs(srv);
    assert.equal(w.headers.authorization, `Bearer ${TOKEN}`);
    assert.deepEqual(w.query, {});
    assert.equal(savedCursor(dir), 3);
  } finally {
    await srv.close();
  }
});

test("ctx watch 断线按游标重连: 服务端重发的旧事件不重复交出, 续上新的; 下次启动从存的游标开始", async () => {
  const { srv, dir } = await setup(undefined, (s, n, req) => {
    if (n === 1) {
      replay(s, req.query, STORE.slice(0, 2));
      return setTimeout(() => s.end(closeFrame(1001)), 100);
    }
    // 第二条连接: 故意从游标 1 起重发, 命令行要按自己的游标丢掉 2
    replay(s, { cursor: 1 });
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--timeout", "4"]);
    assert.equal(r.code, 2, r.stderr);
    assert.deepEqual(lines(r.stdout).map((e) => e.cursor), [1, 2, 3]);
    assert.match(r.stderr, /连接断开 \(关闭码 1001\), 1 秒后从游标 2 重连/);
    assert.deepEqual(wsReqs(srv).map((w) => w.query.cursor), [undefined, "2"]);
    const again = await run(dir, srv.base, ["ctx", "watch", "--timeout", "1"]);
    assert.equal(again.stdout, "");
    assert.equal(wsReqs(srv).at(-1).query.cursor, "3");
  } finally {
    await srv.close();
  }
});

test("ctx watch 过滤原样交给服务端: --mention-only --room 多群 --from; --cursor 盖过存的游标", async () => {
  const { srv, dir } = await setup(undefined, (s) => batch(s, [STORE[1]]));
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--mention-only", "--room", "g1, g2", "--topic", "7", "--from", "恒心", "--kind", "text,file", "--cursor", "#1", "--timeout", "1"]);
    assert.equal(r.code, 2, r.stderr);
    assert.deepEqual(wsReqs(srv)[0].query, { cursor: "1", room: "g1,g2", topic: "7", from: "恒心", kind: "text,file", mention: "1" });
    assert.deepEqual(lines(r.stdout), [STORE[1]]);
    assert.match(r.stderr, /服务端过滤 room=g1%2Cg2&topic=7&from=.+&kind=text%2Cfile&mention=1/);
    const bad = await run(dir, srv.base, ["ctx", "watch", "--cursor", "abc"]);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /--cursor 要是非负整数/);
  } finally {
    await srv.close();
  }
});

test("ctx watch 服务端标了 gap: gap 后第一行带 gap 段, stderr 提醒可能漏了; 批游标越过被过滤的也跟上", async () => {
  const gap = { from: 3, to: 49 };
  const { srv, dir } = await setup(undefined, (s) => batch(s, [evt(50, "g1", "离线很久后的"), evt(51, "g1", "接着的")], { gap, cursor: 60 }));
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--cursor", "3", "--timeout", "1"]);
    assert.deepEqual(lines(r.stdout), [{ ...evt(50, "g1", "离线很久后的"), gap }, evt(51, "g1", "接着的")]);
    assert.match(r.stderr, /游标 3 到 49 之间积压太多没补发/);
    assert.equal(savedCursor(dir), 60);
  } finally {
    await srv.close();
  }
});

test("ctx watch --exec 逐条交给命令: stdin 是那一行, 环境变量带 seq/room/topic/cursor; 非 0 停下以它退出, 游标不越过失败那条", async () => {
  const { srv, dir } = await setup(undefined, (s, _n, req) => replay(s, req.query));
  const cmd = `node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const e=JSON.parse(s);console.log([process.env.AIOA_CTX_SEQ,process.env.AIOA_CTX_ROOM,process.env.AIOA_CTX_TOPIC,process.env.AIOA_CTX_CURSOR,e.text].join('|'));process.exit(e.cursor===3?3:0)})"`;
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--exec", cmd, "--timeout", "5"]);
    assert.equal(r.code, 3, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), ["101|g1||1|第一条", "102|g2||2|第二条 @Codex", "103|g1|7|3|议题里的"]);
    assert.match(r.stderr, /命令退出码 3, 游标停在 2: 下次从这里重收 #103 \(游标 3\)/);
    assert.equal(savedCursor(dir), 2);
    const again = await run(dir, srv.base, ["ctx", "watch", "--timeout", "1"]);
    assert.deepEqual(lines(again.stdout).map((e) => e.cursor), [3]);
  } finally {
    await srv.close();
  }
});

test("ctx watch 第一次从现在开始: 记下 hello 给的起点, 重启后从那里续传", async () => {
  const { srv, dir } = await setup(undefined, (s) => frame(s, { t: "ctx_stream_hello", cursor: 40, head: 40, filter: {}, heartbeatS: 30 }));
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--timeout", "1"]);
    assert.equal(r.code, 2, r.stderr);
    assert.equal(r.stdout, "");
    assert.equal(savedCursor(dir), 40);
    await run(dir, srv.base, ["ctx", "watch", "--timeout", "1"]);
    assert.equal(wsReqs(srv).at(-1).query.cursor, "40");
  } finally {
    await srv.close();
  }
});

test("ctx watch --poll 长轮询: 带游标与过滤取批, 空批跟上服务端 head 游标", async () => {
  const { srv, dir } = await setup(({ path, query }) => {
    if (path !== STREAM) return undefined;
    const c = Number(query.cursor ?? 0);
    if (c < 3) return { json: { events: STORE.filter((e) => e.cursor > c), cursor: 3, head: 9, more: true } };
    return { json: { events: [], cursor: 9, head: 9 } };
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--poll", "--wait", "1", "--mention-only", "--timeout", "2"]);
    assert.equal(r.code, 2, r.stderr);
    assert.deepEqual(lines(r.stdout).map((e) => e.cursor), [1, 2, 3]);
    const polls = srv.reqs.filter((q) => q.method === "GET" && q.path === STREAM);
    assert.equal(polls[0].query.mention, "1");
    assert.equal(polls[0].query.wait, "1");
    assert.equal(polls[0].query.format, "json");
    assert.equal(polls[1].query.cursor, "3");
    assert.equal(savedCursor(dir), 9);
    assert.equal(wsReqs(srv).length, 0);
    // 显式 --poll 的长轮询带回落原因 poll 与调用方 (#2130)
    assert.equal(polls[0].headers["x-aioa-relay-fallback"], "poll");
    assert.equal(polls[0].headers["x-aioa-caller"], "watch");
  } finally {
    await srv.close();
  }
});

test("ctx watch 服务端没有全局流: WS 握手失败退回长轮询, 也是 404 时退出 1 并说清楚", async () => {
  const { srv, dir } = await setup();
  try {
    const r = await run(dir, srv.base, ["ctx", "watch"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /WS 连不上, 改用长轮询/);
    assert.match(r.stderr, /服务端还没有全局消息流/);
    assert.equal(r.stdout, "");
  } finally {
    await srv.close();
  }
});

test("ctx watch WS 握手失败回落长轮询 (#2130): 长轮询带 ws_down 与调用方, 到期回去再试 WS, 连上后不再长轮询", async () => {
  const { srv, dir } = await setup(
    async ({ path, query }) => {
      if (path !== STREAM) return undefined;
      await new Promise((r) => setTimeout(r, 100));
      return { json: { events: [], cursor: Number(query.cursor ?? 0), head: HEAD } };
    },
    (s, _n, q) => replay(s, q.query),
  );
  // 第一次握手回 404 (部署 / 重启那一刻), 之后照常升级
  const [orig] = srv.srv.listeners("upgrade");
  srv.srv.removeAllListeners("upgrade");
  let first = true;
  srv.srv.on("upgrade", (req, socket) => {
    if (!first) return orig(req, socket);
    first = false;
    srv.reqs.push({ method: "WS", path: new URL(req.url, "http://x").pathname, query: {}, headers: req.headers });
    socket.end("HTTP/1.1 503 Service Unavailable\r\n\r\n");
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--timeout", "3"], { HXAIOA_WS_RETRY_MS: "800" });
    assert.equal(r.code, 2, r.stderr);
    assert.match(r.stderr, /改用长轮询, .* 分钟后再试 WS/);
    assert.deepEqual(lines(r.stdout).map((e) => e.cursor), [1, 2, 3]);
    const polls = srv.reqs.filter((q) => q.method === "GET" && q.path === STREAM);
    assert.ok(polls.length > 0);
    for (const q of polls) {
      assert.equal(q.headers["x-aioa-relay-fallback"], "ws_down");
      assert.equal(q.headers["x-aioa-caller"], "watch");
    }
    const ws = wsReqs(srv);
    assert.equal(ws.length, 2);
    // 第二次 WS 连上之后没有再长轮询
    assert.ok(srv.reqs.lastIndexOf(polls.at(-1)) < srv.reqs.indexOf(ws[1]));
  } finally {
    await srv.close();
  }
});

test("ctx watch 令牌被吊销 (关闭码 4401) 退出 1", async () => {
  const { srv, dir } = await setup(undefined, (s) => {
    batch(s, [STORE[0]]);
    setTimeout(() => s.write(closeFrame(4401)), 100);
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "watch"]);
    assert.equal(r.code, 1);
    assert.deepEqual(lines(r.stdout).map((e) => e.cursor), [1]);
    assert.match(r.stderr, /外接令牌无效或已过期/);
  } finally {
    await srv.close();
  }
});

test("ctx watch 收到 SIGTERM 正常停: 退出 0, 已交出的游标存好", async () => {
  const { srv, dir } = await setup(undefined, (s, _n, req) => replay(s, req.query));
  try {
    const c = spawn(process.execPath, [MAIN, "ctx", "watch"], { env: { ...process.env, HXAIOA_HOME: dir, HXAIOA_NO_SELF_UPDATE: "1" } });
    let out = "";
    c.stdout.on("data", (d) => {
      out += d;
      if (lines(out).length === STORE.length) c.kill("SIGTERM");
    });
    const code = await new Promise((r) => c.on("close", r));
    assert.equal(code, 0);
    assert.equal(lines(out).length, 3);
    assert.equal(savedCursor(dir), 3);
  } finally {
    await srv.close();
  }
});

test("ctx watch --kind op_state (#1053): 操作状态帧 stdout 一行 NDJSON, stderr 打服务端写好的人话, 不动游标", async () => {
  const OP = { kind: "op_state", op: "dispatch", seq: 42, room: "g1", agent: "ctx_x", agentName: "开发-甲", state: "failed", reason: "ip", rotations: 3, ts: 1, text: "[派活] 开发-甲 #42 失败: IP 被拦 (已换 3 次)" };
  const { srv, dir } = await setup(undefined, (s, _n, req) => {
    frame(s, { t: "ctx_stream_hello", cursor: Number(req.query.cursor ?? 0), head: HEAD, filter: {}, heartbeatS: 30 });
    frame(s, { t: "ctx_op", event: OP });
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--kind", "op_state", "--timeout", "2"]);
    assert.equal(r.code, 2, r.stderr);
    assert.deepEqual(lines(r.stdout), [OP]);
    assert.match(r.stderr, /ctx watch: \[派活\] 开发-甲 #42 失败: IP 被拦 \(已换 3 次\)/);
    assert.deepEqual(wsReqs(srv)[0].query, { kind: "op_state" });
    assert.equal(savedCursor(dir), 0);
  } finally {
    await srv.close();
  }
});

test("ctx watch: 图片与文件行多带取回命令 fetch (#1047), 文字行不带", async () => {
  const store = [evt(1, "g1", "看图"), { ...evt(2, "g1", "a.png 2KB"), kind: "image" }, { ...evt(3, "g1", "r.pdf 1MB"), kind: "file" }];
  const { srv, dir } = await setup(undefined, (s, _n, req) => replay(s, req.query, store));
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--timeout", "2"]);
    assert.equal(r.code, 2, r.stderr);
    assert.deepEqual(lines(r.stdout).map((e) => e.fetch), [undefined, "hxaioa ctx file 102", "hxaioa ctx file 103"]);
  } finally {
    await srv.close();
  }
});

test("ctx watch 回合段 (#2350): WS 帧 ctx_turn 按 (turn, n) 去重, 一行 kind=turn_seg, stderr 打第几段, 不动游标; 长轮询带 turn 续 turnAt", async () => {
  const seg = (n, text) => ({ room: "g1", roomTitle: "产研群", seq: 50, from: "ctx:a", fromName: "A", text, mentionsMe: false, kind: "card", ts: 1, turn: "e_t", n, src: `r${n}`, tid: n });
  const { srv, dir } = await setup(undefined, (s, _n, req) => {
    frame(s, { t: "ctx_stream_hello", cursor: Number(req.query.cursor ?? 0), head: HEAD, filter: {}, heartbeatS: 30 });
    for (const x of [seg(1, "段1"), seg(2, "段2"), seg(2, "段2"), seg(3, "段3")]) frame(s, { t: "ctx_turn", event: x });
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "watch", "--timeout", "2"]);
    assert.equal(r.code, 2, r.stderr);
    assert.deepEqual(lines(r.stdout).map((e) => [e.kind, e.n, e.text]), [["turn_seg", 1, "段1"], ["turn_seg", 2, "段2"], ["turn_seg", 3, "段3"]]);
    assert.match(r.stderr, /#50 A 第 2 段: 段2/);
    assert.equal(savedCursor(dir), 0);
  } finally {
    await srv.close();
  }
  const p = await setup(({ path, query }) => {
    if (path !== STREAM) return undefined;
    const t = Number(query.turn);
    return { json: { events: [], cursor: 0, head: 0, turns: t < 2 ? [seg(1, "段1"), seg(2, "段2")] : [seg(2, "段2")], turnAt: 2 } };
  });
  try {
    const r = await run(p.dir, p.srv.base, ["ctx", "watch", "--poll", "--wait", "1", "--timeout", "2"]);
    assert.equal(r.code, 2, r.stderr);
    assert.deepEqual(lines(r.stdout).map((e) => e.n), [1, 2], "重推的同号段不再交出");
    const polls = p.srv.reqs.filter((q) => q.method === "GET" && q.path === STREAM);
    assert.equal(polls[0].query.turn, "0");
    assert.equal(polls[1].query.turn, "2");
  } finally {
    await p.srv.close();
  }
});
