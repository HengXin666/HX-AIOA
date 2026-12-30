// hxaioa ctx await (#998 切片3, #1044): 派活后挂起等回复, 别人一回就打印退出; 等待走全局流的一条 WS, 连不上退回长轮询
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const STREAM = `${CTX}/stream`;
const ME = { id: "ctx_ab12", name: "调度", scope: { kind: "workspace", id: "w:1" }, perms: ["read", "send"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const evt = (seq, name, text, from = `u:${name}`, extra = {}) => ({ cursor: seq, room: "g1", roomTitle: "产研群", seq, from, fromName: name, text, mentionsMe: false, kind: "text", ts: seq, ...extra });
const SELF = (seq) => evt(seq, "调度", "@白泽 做 A", "ctx:ctx_ab12");
const hello = (cursor) => ({ t: "ctx_stream_hello", cursor, head: cursor, filter: {}, heartbeatS: 30 });
const batch = (events, cursor = events.at(-1).cursor) => ({ t: "ctx_stream", events, cursor, head: cursor });
const wsReqs = (srv) => srv.reqs.filter((q) => q.method === "WS" && q.path === STREAM);
// 直连谁 (/ctx/relay, #1409) 问一次不算流的读; ctx login 后的工作区自检 (#2024) 读一次清单也不算
const reads = (srv) => srv.reqs.filter((q) => q.method === "GET" && q.path !== `${CTX}/me` && q.path !== `${CTX}/relay` && q.path !== `${CTX}/workspaces`);

async function logged(handler = () => undefined, onWs = null) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)), { ws: !!onWs });
  if (onWs) srv.srv.on("ws", (s) => onWs(s, wsReqs(srv).at(-1)));
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

test("ctx await 一条 WS: 服务端按群过滤, 跳过自己的, 别人一回就打印并退出 0, 不再按秒读", async () => {
  const { srv, dir } = await logged(undefined, () => {
    setTimeout(() => {
      srv.push(hello(5001));
      srv.push(batch([SELF(5002)]));
    }, 50);
    setTimeout(() => srv.push(batch([evt(5003, "白泽", "收到, 在做")])), 1500);
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "await", "g1", "--after", "5001", "--timeout", "20"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "#5003 白泽: 收到, 在做\n");
    const ws = wsReqs(srv);
    assert.equal(ws.length, 1);
    assert.deepEqual(ws[0].query, { cursor: "5001", room: "g1" });
    assert.deepEqual(reads(srv), []);
    // 令牌 id 登录时已存 (#1719): 只有 login 那一次问 ctx/me
    assert.equal(srv.reqs.filter((q) => q.method === "GET" && q.path === `${CTX}/me`).length, 1);
  } finally {
    await srv.close();
  }
});

test("ctx await --topic --from: 议题交给服务端过滤, 只认指定的人, --json 每行一条", async () => {
  const { srv, dir } = await logged(undefined, () =>
    setTimeout(() => {
      srv.push(hello(5001));
      srv.push(batch([evt(5003, "路人", "插一句", "u:路人", { topicId: 12 }), evt(5004, "白泽", "做完了", "u:白泽", { topicId: 12 })]));
    }, 50),
  );
  try {
    const r = await run(dir, srv.base, ["ctx", "await", "g1", "--after", "5001", "--topic", "12", "--from", "白泽", "--json"]);
    assert.equal(r.code, 0, r.stderr);
    const lines = r.stdout.trim().split("\n").map((s) => JSON.parse(s));
    assert.deepEqual(lines, [{ seq: 5004, ts: 5004, room: "g1", topicId: 12, from: "u:白泽", name: "白泽", kind: "text", text: "做完了" }]);
    assert.deepEqual(wsReqs(srv)[0].query, { cursor: "5001", room: "g1", topic: "12" });
  } finally {
    await srv.close();
  }
});

test("ctx await 到点没人回退出 2, 等多久都只连 1 次, 接着等的命令用最后的游标", async () => {
  const { srv, dir } = await logged(undefined, () =>
    setTimeout(() => {
      srv.push(hello(5001));
      srv.push(batch([SELF(5006)]));
    }, 50),
  );
  try {
    const idle = await run(dir, srv.base, ["ctx", "await", "g1", "--after", "5001", "--timeout", "3"]);
    assert.equal(idle.code, 2, idle.stderr);
    assert.equal(idle.stdout, "");
    assert.match(idle.stderr, /hxaioa ctx await g1 --after 5006/);
    assert.equal(wsReqs(srv).length, 1);
    assert.deepEqual(reads(srv), []);
    const bad = await run(dir, srv.base, ["ctx", "await", "g1"]);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /--after/);
  } finally {
    await srv.close();
  }
});

test("ctx await WS 连不上退回长轮询 (wait 封顶 55 秒, 不按秒轮询); 看不到群退出 1", async () => {
  let n = 0;
  const { srv, dir } = await logged((r) => {
    if (r.path !== STREAM) return undefined;
    if (r.query.room === "nope") return { status: 403, json: { error: "群 nope 不在这把令牌的可读范围" } };
    return { json: ++n === 1 ? { events: [SELF(5002)], cursor: 5002, head: 5002 } : { events: [evt(5003, "白泽", "好")], cursor: 5003, head: 5003 } };
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "await", "g1", "--after", "5001", "--timeout", "100"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "#5003 白泽: 好\n");
    const polls = reads(srv);
    assert.deepEqual(polls.map((q) => [q.query.cursor, q.query.wait, q.query.room]), [["5001", "55", "g1"], ["5002", "55", "g1"]]);
    const denied = await run(dir, srv.base, ["ctx", "await", "nope", "--after", "5001", "--timeout", "5"]);
    assert.equal(denied.code, 1);
    assert.match(denied.stderr, /不在这把令牌的可读范围/);
  } finally {
    await srv.close();
  }
});

// #2403: 桥接 Agent 先回一句过渡话 ("好的, 我先看看") 时回合卡还在工作中, 不算回完; 等它落定 (回执并进卡换新序号) 才打印退出
test("ctx await 进行中的回合卡不算回完, 等落定那条; 行上带回合状态", async () => {
  const going = { state: "working", at: 1, beat: Date.now(), seg: 1 };
  const done = { state: "done", at: 1_800_000_000_000 };
  const { srv, dir } = await logged(undefined, () => {
    setTimeout(() => {
      srv.push(hello(5001));
      srv.push(batch([evt(5003, "白泽", "好的, 我先看看工作区", "ctx:ctx_bz", { bot: true, turnState: going })]));
    }, 50);
    setTimeout(() => srv.push(batch([evt(5009, "白泽", "做完了, PR #12", "ctx:ctx_bz", { bot: true, turnState: done })])), 1500);
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "await", "g1", "--after", "5001", "--timeout", "20"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^#5009 白泽 \[已完成 · \d\d:\d\d 落定\]: 做完了, PR #12\n$/);
    assert.doesNotMatch(r.stdout, /过渡|先看看/);
    assert.match(r.stderr, /白泽 还在\[工作中/);
  } finally {
    await srv.close();
  }
});

test("ctx await 回合掉线 / 出错照常返回, 不干等", async () => {
  const { srv, dir } = await logged(undefined, () =>
    setTimeout(() => {
      srv.push(hello(5001));
      srv.push(batch([evt(5003, "白泽", "好的", "ctx:ctx_bz", { bot: true, turnState: { state: "offline", at: 1, beat: 1 } })]));
    }, 50),
  );
  try {
    const r = await run(dir, srv.base, ["ctx", "await", "g1", "--after", "5001", "--timeout", "20", "--json"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).turn.state, "offline");
  } finally {
    await srv.close();
  }
});
