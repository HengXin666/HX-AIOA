// hxaioa ctx listen 走 WS (#321): 重连, 去重, 吊销, 超时, --poll, 处理中
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const TOKEN = "hxc_test";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", id: "g1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
const PACKET_TEXT = "cursor=4512\n## 触发\n#4512 01:02 恒心: @Codex 你来看看";
const msg = (seq, text) => ({ seq, ts: 1, room: "g1", from: "u:1", name: "恒心", kind: "text", text });
const PACKET = { trigger: msg(4512, "@Codex 你来看看"), chain: [], context: [], cursor: 4512 };
const trigger = (packet) => ({ t: "ctx_trigger", packet });
// 关闭帧: 状态码两字节
const closeFrame = (code) => Buffer.from([0x88, 2, code >> 8, code & 0xff]);
const cursorOf = (dir) => readJsonFile(join(dir, "ctx-state.json")).profiles.default.cursor;
const wsReqs = (srv) => srv.reqs.filter((r) => r.method === "WS");

async function setup(handler, onWs) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)), { ws: true });
  let n = 0;
  srv.srv.on("ws", (socket) => onWs(socket, ++n, srv));
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, TOKEN]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

test("ctx listen 默认走 WS: 带令牌头与游标, 文本模式取同一条触发的渲染, 打印后记游标", async () => {
  const { srv, dir } = await setup(
    ({ path, query }) => (path === `${CTX}/listen` && query.wait === "0" && query.cursor === "4511" ? { text: PACKET_TEXT, headers: { "X-Ctx-Cursor": "4512", "X-Ctx-Room": "g1" } } : undefined),
    (_s, _n, s) => s.push(trigger(PACKET)),
  );
  try {
    const l = await run(dir, srv.base, ["ctx", "listen"]);
    assert.equal(l.code, 0, l.stderr);
    assert.equal(l.stdout, `${PACKET_TEXT}\n`);
    const [w] = wsReqs(srv);
    assert.deepEqual(w.query, { cursor: "4500" });
    assert.equal(w.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(srv.reqs.filter((r) => r.method === "GET" && r.path === `${CTX}/listen`).length, 1);
    assert.equal(cursorOf(dir), 4512);
  } finally {
    await srv.close();
  }
});

test("ctx listen --exec: 断线退避重连, 旧触发不重复交出, 子进程期间报处理中, 结束清除", async () => {
  const { srv, dir } = await setup(
    ({ path }) => (path === `${CTX}/working` ? { json: { ok: true, ttl: 90 } } : undefined),
    (socket, n, s) => {
      if (n === 1) return socket.end(closeFrame(1001));
      s.push(trigger({ ...PACKET, cursor: 4400, trigger: msg(4400, "旧的") }));
      s.push(trigger(PACKET));
    },
  );
  try {
    const cmd = `node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(process.env.AIOA_CTX_SEQ+' '+process.env.AIOA_CTX_ROOM+' '+JSON.parse(s).trigger.text))"`;
    const l = await run(dir, srv.base, ["ctx", "listen", "--json", "--exec", cmd]);
    assert.equal(l.code, 0, l.stderr);
    assert.equal(l.stdout, "4512 g1 @Codex 你来看看");
    assert.match(l.stderr, /监听连接断开, [12] 秒后重连/);
    assert.deepEqual(wsReqs(srv).map((r) => r.query.cursor), ["4500", "4500"]);
    const work = srv.reqs.filter((r) => r.path === `${CTX}/working`);
    assert.deepEqual(work.map((r) => r.body), [{ room: "g1", on: true }, { room: "g1", on: false }]);
    assert.equal(cursorOf(dir), 4512);
  } finally {
    await srv.close();
  }
});

test("ctx listen: 令牌吊销 (4401) 退出 1; --timeout 到了退出 2, 游标推到服务端 head; --poll 不连 WS", async () => {
  let revoke = true;
  const { srv, dir } = await setup(
    ({ path }) => (path === `${CTX}/listen` ? { status: 204, text: "", headers: { "X-Ctx-Cursor": "4501" } } : undefined),
    (socket) => revoke && socket.end(closeFrame(4401)),
  );
  try {
    const r = await run(dir, srv.base, ["ctx", "listen"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /外接令牌无效或已过期/);
    revoke = false;
    const t = await run(dir, srv.base, ["ctx", "listen", "--timeout", "1"]);
    assert.equal(t.code, 2, t.stderr);
    assert.equal(cursorOf(dir), 4501);
    const before = wsReqs(srv).length;
    const p = await run(dir, srv.base, ["ctx", "listen", "--poll", "--timeout", "1", "--wait", "1"]);
    assert.equal(p.code, 2, p.stderr);
    assert.equal(wsReqs(srv).length, before);
    assert.equal(cursorOf(dir), 4501);
  } finally {
    await srv.close();
  }
});

test("ctx working: POST {room, on}, --off 清除, 缺 --room 报错", async () => {
  const { srv, dir } = await setup(({ path }) => (path === `${CTX}/working` ? { json: { ok: true, ttl: 90 } } : undefined), () => {});
  try {
    const on = await run(dir, srv.base, ["ctx", "working", "--room", "g1"]);
    assert.equal(on.code, 0, on.stderr);
    assert.match(on.stdout, /g1 显示 "处理中", 约 90 秒/);
    const off = await run(dir, srv.base, ["ctx", "working", "--room", "g1", "--off"]);
    assert.match(off.stdout, /已清除 g1/);
    assert.deepEqual(srv.reqs.filter((r) => r.path === `${CTX}/working`).map((r) => r.body), [{ room: "g1", on: true }, { room: "g1", on: false }]);
    assert.equal((await run(dir, srv.base, ["ctx", "working"])).code, 1);
  } finally {
    await srv.close();
  }
});

// 发关闭帧后不关 TCP (线上 Cloudflare 与 workerd 都可能这样): 不再回应客户端的关闭帧
const closeHalfOpen = (socket, code) => {
  socket.removeAllListeners("data");
  socket.on("data", () => {});
  socket.write(closeFrame(code));
};
const QUICK_EXIT_MS = 2000;

test("ctx listen: 服务端发 4401 关闭帧但不关 TCP, 2 秒内退出 1", async () => {
  const { srv, dir } = await setup(() => undefined, (socket) => setTimeout(() => closeHalfOpen(socket, 4401), 100));
  try {
    const t0 = Date.now();
    const r = await run(dir, srv.base, ["ctx", "listen"]);
    const spent = Date.now() - t0;
    assert.equal(r.code, 1, r.stderr);
    assert.match(r.stderr, /外接令牌无效或已过期/);
    assert.ok(spent < QUICK_EXIT_MS, `用了 ${spent} ms`);
  } finally {
    await srv.close();
  }
});

test("ctx listen: 服务端发非 4401 关闭帧但不关 TCP, 按退避重连拿到触发, 进程正常退出", async () => {
  const { srv, dir } = await setup(
    () => undefined,
    (socket, n, s) => (n === 1 ? setTimeout(() => closeHalfOpen(socket, 1011), 100) : s.push(trigger(PACKET))),
  );
  try {
    const t0 = Date.now();
    const r = await run(dir, srv.base, ["ctx", "listen", "--json"]);
    const spent = Date.now() - t0;
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).cursor, 4512);
    assert.match(r.stderr, /监听连接断开, 1 秒后重连/);
    assert.equal(wsReqs(srv).length, 2);
    assert.ok(spent < QUICK_EXIT_MS + 1000, `用了 ${spent} ms`);
  } finally {
    await srv.close();
  }
});

test("ctx listen --poll: 吊销放掉长轮询后下一次 401, 退出 1", async () => {
  let n = 0;
  const { srv, dir } = await setup(({ path }) => {
    if (path !== `${CTX}/listen`) return undefined;
    return ++n === 1 ? { status: 204, text: "", headers: { "X-Ctx-Cursor": "4500" } } : { status: 401, json: { error: "外接令牌无效或已过期", code: "unauthorized" } };
  }, () => {});
  try {
    const t0 = Date.now();
    const r = await run(dir, srv.base, ["ctx", "listen", "--poll"]);
    const spent = Date.now() - t0;
    assert.equal(r.code, 1, r.stderr);
    assert.match(r.stderr, /外接令牌无效或已过期/);
    assert.ok(spent < QUICK_EXIT_MS + 1000, `用了 ${spent} ms`);
  } finally {
    await srv.close();
  }
});

// 拿不到底层 socket (undici 诊断通道变了) 时, 客户端无法自己拆掉连接
const NO_TAP = `import dc from "node:diagnostics_channel";\ndc.subscribe = () => {};\n`;

test("ctx listen: 交出触发后服务端不回关闭帧也不关 TCP, 底层 socket 拆不掉, 进程照样立刻退出", async () => {
  const { srv, dir } = await setup(
    () => undefined,
    (socket, _n, s) => {
      socket.removeAllListeners("data");
      socket.on("data", () => {});
      s.push(trigger(PACKET));
    },
  );
  const preload = join(dir, "no-tap.mjs");
  writeFileSync(preload, NO_TAP);
  try {
    const t0 = Date.now();
    const r = await run(dir, srv.base, ["ctx", "listen", "--json"], { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` });
    const spent = Date.now() - t0;
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).cursor, 4512);
    assert.equal(cursorOf(dir), 4512);
    assert.ok(spent < QUICK_EXIT_MS, `用了 ${spent} ms`);
  } finally {
    await srv.close();
  }
});

test("ctx listen --follow (#1166): 一条连接依次交出多条触发, 命令失败只记一行接着等, 到 --timeout 退出 2", async () => {
  const P2 = { ...PACKET, cursor: 4513, trigger: msg(4513, "@Codex 第二件") };
  const P3 = { ...PACKET, cursor: 4514, trigger: msg(4514, "@Codex 第三件") };
  const { srv, dir } = await setup(
    ({ path }) => (path === `${CTX}/working` ? { json: { ok: true, ttl: 90 } } : path === `${CTX}/listen` ? { json: { idle: true, cursor: 4514 } } : undefined),
    (_socket, _n, s) => {
      s.push(trigger(PACKET));
      s.push(trigger(P2));
      s.push(trigger(PACKET));
      s.push(trigger(P3));
    },
  );
  try {
    const cmd = `node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const t=JSON.parse(s).trigger;process.stdout.write(t.seq+';');process.exit(t.seq===4513?7:0)})"`;
    const l = await run(dir, srv.base, ["ctx", "listen", "--follow", "--json", "--exec", cmd, "--timeout", "3"]);
    assert.equal(l.code, 2, l.stderr);
    assert.equal(l.stdout, "4512;4513;4514;");
    assert.match(l.stderr, /命令退出码 7, 跳过 #4513/);
    assert.equal(wsReqs(srv).length, 1, "只建一次连接");
    assert.equal(cursorOf(dir), 4514);
  } finally {
    await srv.close();
  }
});
