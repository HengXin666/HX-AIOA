// #114 回归: watch 只在消息交给调用方后推进 head, --once 结束后到的消息下次 read --new 还能拿到
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { reconnectDelay } from "../src/watch.mjs";
import { batch, ev, fakeServer, home, readJsonFile, run } from "./helpers.mjs";

const CFG = { me: { name: "イデア", channel: "g1", sourceId: "agent:1" } };
const ME = { me: CFG.me };

test("定时拉取分支: 同一批两条, --once 只交出第一条, head 停在它", async () => {
  const srv = await fakeServer(({ path, query }) => {
    if (path === "/api/v1/chat-agent/me") return { json: ME };
    if (path === "/api/v1/chats/g1/messages") {
      const all = [ev(848, "自己的", "agent"), ev(849, "第一条"), ev(850, "第二条")].filter((e) => e.seq > Number(query.since));
      return { json: { messages: all, head: 850 } };
    }
  });
  const dir = home(CFG);
  try {
    const w = await run(dir, srv.base, ["watch", "--once", "--timeout", "5"]);
    assert.equal(w.code, 0, w.stderr);
    assert.match(w.stdout, /#849 .*第一条/);
    assert.doesNotMatch(w.stdout, /#850/);
    const st = readJsonFile(join(dir, "state.json"));
    assert.equal(st.heads.g1, 849);
    assert.equal(st.last, 849);

    const r = await run(dir, srv.base, ["read", "--new"]);
    assert.match(r.stdout, /#850 .*第二条/);
    assert.equal(srv.reqs.at(-1).query.since, "849");
  } finally {
    await srv.close();
  }
});

// 服务端: 群 g1 的消息按 since 给; 长连上推的是全局流 (#1195) 的批
function roomServer(list, opts) {
  return fakeServer(({ path, query }) => {
    if (path === "/api/v1/chat-agent/me") return { json: ME };
    if (path === "/api/v1/chats/g1/messages") return { json: { messages: list().filter((e) => e.seq > Number(query.since)), head: list().at(-1)?.seq ?? 0 } };
  }, opts);
}
const pulls = (srv) => srv.reqs.filter((r) => r.path === "/api/v1/chats/g1/messages");

test("长连分支: 订 /ctx/stream 不再用 role=chat; 流里连来两条, 按群拉原消息, --once 只交出第一条, last 不越过它", async () => {
  const msgs = [ev(849, "第一条"), ev(850, "第二条")];
  const srv = await roomServer(() => msgs, { ws: true });
  srv.srv.on("ws", () => setTimeout(() => srv.push(batch(...msgs)), 200));
  const dir = home(CFG);
  try {
    const w = await run(dir, srv.base, ["watch", "--once", "--timeout", "5"]);
    assert.equal(w.code, 0, w.stderr);
    assert.match(w.stdout, /#849/);
    assert.doesNotMatch(w.stdout, /#850/);
    const st = readJsonFile(join(dir, "state.json"));
    assert.equal(st.last, 849);
    assert.equal(st.heads.g1, 849);
    const conn = srv.reqs.filter((r) => r.method === "WS");
    assert.deepEqual(
      conn.map((r) => r.path),
      ["/api/v1/ctx/stream"],
    );
    assert.equal(conn[0].query.role, undefined);
    assert.equal(conn[0].query.token, undefined);
    assert.equal(conn[0].headers.authorization, "Bearer k-test");
  } finally {
    await srv.close();
  }
});

test("长连分支: 自己发的与别的群的不拉, --json 输出原样 Envelope; 下一批人发的才叫醒", async () => {
  const mine = { ...ev(860, "我自己"), source: { id: "agent:1", name: "イデア", type: "agent" } };
  const other = ev(861, "别的群", "user", "g9");
  const human = ev(862, "主人说");
  const msgs = [mine, human];
  const srv = await roomServer(() => msgs, { ws: true });
  srv.srv.on("ws", () => {
    setTimeout(() => srv.push(batch(mine, other)), 150);
    setTimeout(() => srv.push(batch(human)), 400);
  });
  const dir = home(CFG);
  try {
    const w = await run(dir, srv.base, ["watch", "--once", "--json", "--timeout", "5"]);
    assert.equal(w.code, 0, w.stderr);
    assert.deepEqual(JSON.parse(w.stdout.trim()), human);
    assert.equal(pulls(srv).length, 1);
  } finally {
    await srv.close();
  }
});

test("--once 等满没消息: 不推进 head", async () => {
  const srv = await fakeServer(({ path }) => {
    if (path === "/api/v1/chat-agent/me") return { json: ME };
    if (path === "/api/v1/chats/g1/messages") return { json: { messages: [], head: 0 } };
  });
  const dir = home(CFG);
  try {
    const w = await run(dir, srv.base, ["watch", "--once", "--timeout", "1"]);
    assert.equal(w.code, 2);
    const p = join(dir, "state.json");
    assert.ok(!existsSync(p) || readJsonFile(p).heads?.g1 === undefined);
  } finally {
    await srv.close();
  }
});

test("重连退避: 1 秒起翻倍封顶 30 秒, 抖动加 0-50%", () => {
  const seq = (r) => [1, 2, 3, 4, 5, 6, 7, 10].map((n) => reconnectDelay(n, () => r));
  assert.deepEqual(seq(0), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.deepEqual(seq(1), [1500, 3000, 6000, 12000, 24000, 45000, 45000, 45000]);
  for (let i = 0; i < 50; i++) {
    const d = reconnectDelay(3);
    assert.ok(d >= 4000 && d <= 6000, String(d));
  }
});

test("长连断了按退避重连, 不退回定时拉取, 重连后照样收到", async () => {
  let n = 0;
  const srv = await roomServer(() => [ev(851, "重连后")], { ws: true });
  srv.srv.on("ws", (socket) => {
    if (++n === 1) return setTimeout(() => socket.destroy(), 100);
    setTimeout(() => srv.push(batch(ev(851, "重连后"))), 100);
  });
  const dir = home(CFG);
  try {
    const w = await run(dir, srv.base, ["watch", "--once", "--timeout", "8"]);
    assert.equal(w.code, 0, w.stderr);
    assert.match(w.stdout, /#851 .*重连后/);
    assert.match(w.stderr, /秒后重连/);
    assert.equal(srv.reqs.filter((r) => r.method === "WS").length, 2);
    assert.equal(pulls(srv).length, 1, "只有被流叫醒的那一次拉, 没有定时拉取");
  } finally {
    await srv.close();
  }
});

// 本地 wrangler (workerd) 删 key 时发了 4401 关闭帧却不关 TCP; 长连握手又复用了 whoami 留下的 HTTP 长连接
test("删 key: 收到 4401 关闭帧而对端不关 TCP, watch 退出 1 提示密钥失效, 不重连不拉取", async () => {
  const srv = await roomServer(() => [], { ws: true });
  srv.srv.on("ws", (socket) => {
    socket.removeAllListeners("data");
    const body = Buffer.concat([Buffer.from([0x11, 0x31]), Buffer.from("revoked")]);
    setTimeout(() => socket.write(Buffer.concat([Buffer.from([0x88, body.length]), body])), 200);
  });
  const dir = home(CFG);
  try {
    const w = await run(dir, srv.base, ["watch", "--timeout", "10"]);
    assert.equal(w.code, 1, w.stderr);
    assert.match(w.stderr, /密钥已失效/);
    assert.doesNotMatch(w.stderr, /重连|定时拉取/);
    assert.equal(srv.reqs.filter((r) => r.method === "WS").length, 1);
    assert.equal(pulls(srv).length, 0);
  } finally {
    await srv.close();
  }
});

test("长连握手不通且拉取回 401: watch 退出 1 提示密钥失效, 不一直重试", async () => {
  const srv = await fakeServer(({ path }) => {
    if (path === "/api/v1/chat-agent/me") return { json: ME };
    if (path === "/api/v1/chats/g1/messages") return { status: 401, json: { error: "未授权" } };
  });
  const dir = home(CFG);
  try {
    const w = await run(dir, srv.base, ["watch", "--timeout", "10", "--interval", "1"]);
    assert.equal(w.code, 1, w.stderr);
    assert.equal(w.stderr.match(/密钥已失效/g)?.length, 1, w.stderr);
    assert.doesNotMatch(w.stderr, /拉取 g1 失败/);
    assert.equal(pulls(srv).length, 1);
  } finally {
    await srv.close();
  }
});
