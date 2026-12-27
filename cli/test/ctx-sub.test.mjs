// hxaioa ctx sub (#1117): 订阅 Agent 的执行, 跑完立刻唤醒拿结果; 只挂一条 WS (kind=op_state), 连上收快照, 重连按快照对账, 不轮询
import assert from "node:assert/strict";
import { test } from "node:test";
import { SubBook, targetOf } from "../src/ctx-sub.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const STREAM = `${CTX}/stream`;
const ME = { id: "ctx_ab12", name: "调度", scope: { kind: "workspace", id: "w:1" }, perms: ["read", "send"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const op = (seq, state, agent = "ctx_bz", agentName = "白泽") => ({ kind: "op_state", op: "dispatch", seq, room: "g1", agent, agentName, state, ts: seq, text: `[派活] ${agentName} #${seq} ${state}` });
const hello = (cursor) => ({ t: "ctx_stream_hello", cursor, head: cursor, filter: { kinds: ["op_state"] }, heartbeatS: 30 });
const snap = (ops) => ({ t: "ctx_op_snap", ops, ts: 1 });
const frame = (event) => ({ t: "ctx_op", event });
const THREAD = { seq: 7001, room: "g1", agents: [{ id: "ctx_bz", name: "白泽" }], replies: [{ seq: 7002, from: "ctx:ctx_bz", name: "白泽", kind: "text", text: "做完了, PR #9" }, { seq: 7003, from: "u:人", name: "人", kind: "text", text: "好" }] };
const wsReqs = (srv) => srv.reqs.filter((q) => q.method === "WS" && q.path === STREAM);
// 直连谁 (#1744 起回合结果先读副本, 这里没有副本主机) 不算取结果
const gets = (srv) => srv.reqs.filter((q) => q.method === "GET" && q.path !== `${CTX}/me` && q.path !== `${CTX}/relay` && q.path !== `${CTX}/workspaces`);

async function logged(onWs) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : r.path === `${CTX}/turn/7001` ? { json: THREAD } : undefined), { ws: true });
  srv.srv.on("ws", (s) => onWs(srv, s, wsReqs(srv).length));
  const dir = home();
  const l = await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"]);
  assert.equal(l.code, 0, l.stderr);
  return { srv, dir };
}

test("在跑的回合跑完立刻退出 0, 打印它的回复; 只连一条 kind=op_state 的 WS, 只读一次 thread", async () => {
  const { srv, dir } = await logged((srv) => {
    setTimeout(() => (srv.push(hello(9)), srv.push(snap([op(7001, "delivered")]))), 50);
    setTimeout(() => srv.push(frame(op(7001, "done"))), 600);
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "sub", "白泽", "--timeout", "20"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, "[派活] 白泽 #7001 done\n  #7002 做完了, PR #9\n");
    assert.match(r.stderr, /在跑: 白泽 #7001 \(delivered\)/);
    assert.deepEqual(wsReqs(srv).map((q) => q.query), [{ kind: "op_state", agent: "白泽" }]);
    assert.deepEqual(gets(srv).map((q) => q.path), [`${CTX}/turn/7001`]);
  } finally {
    await srv.close();
  }
});

test("失败退出 3; --json 一行带 replies", async () => {
  const { srv, dir } = await logged((srv) => {
    setTimeout(() => (srv.push(hello(9)), srv.push(snap([]))), 50);
    setTimeout(() => srv.push(frame(op(7001, "forwarded", "ctx_bz"))), 200);
    setTimeout(() => srv.push(frame({ ...op(7001, "failed"), reason: "no_quota" })), 400);
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "sub", "ctx:ctx_bz", "--json", "--timeout", "20"]);
    assert.equal(r.code, 3, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.deepEqual([o.seq, o.state, o.reason, o.replies.length], [7001, "failed", "no_quota", 1]);
    assert.match(r.stderr, /现在没在跑/);
  } finally {
    await srv.close();
  }
});

test("断线期间落定: 重连后的快照里没了就算跑完 (settled), 不轮询补", async () => {
  const { srv, dir } = await logged((srv, s, n) => {
    if (n === 1) {
      setTimeout(() => (srv.push(hello(9)), srv.push(snap([op(7001, "forwarded")]))), 50);
      setTimeout(() => s.destroy(), 300);
    } else setTimeout(() => (srv.push(hello(12)), srv.push(snap([]))), 50);
  });
  try {
    const r = await run(dir, srv.base, ["ctx", "sub", "白泽", "--json", "--timeout", "20"]);
    assert.equal(r.code, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.deepEqual([o.seq, o.state, o.replies[0].text], [7001, "settled", "做完了, PR #9"]);
    assert.equal(wsReqs(srv).length, 2);
  } finally {
    await srv.close();
  }
});

test("--timeout 到了退出 2", async () => {
  const { srv, dir } = await logged((srv) => setTimeout(() => (srv.push(hello(9)), srv.push(snap([]))), 50));
  try {
    const r = await run(dir, srv.base, ["ctx", "sub", "白泽", "--timeout", "1"]);
    assert.equal(r.code, 2, r.stderr);
  } finally {
    await srv.close();
  }
});

test("账本: --follow 场景每回合各吐一次, all 订阅任何 Agent", () => {
  const b = new SubBook(targetOf("白泽"));
  b.snap([op(1, "delivered")], 1);
  assert.equal(b.op(op(1, "done")).seq, 1);
  assert.equal(b.mine("ctx_x", "别人"), false);
  assert.equal(b.op(op(3, "forwarded")), null);
  assert.equal(b.op(op(3, "failed")).state, "failed");
  assert.equal(targetOf("all"), null);
  assert.deepEqual(targetOf("ctx:ctx_a,白泽"), ["ctx_a", "白泽"]);
  const s = new SubBook(null, 5);
  assert.equal(s.op(op(4, "done")), null);
  assert.equal(s.op(op(5, "done")).seq, 5);
});

test("--seq 指定的回合订阅前已回过: 直接给结果 (读 /turn, 跨议题也行)", async () => {
  const { srv, dir } = await logged((srv) => setTimeout(() => (srv.push(hello(9)), srv.push(snap([]))), 50));
  try {
    const r = await run(dir, srv.base, ["ctx", "sub", "白泽", "--seq", "7001", "--json", "--timeout", "10"]);
    assert.equal(r.code, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.deepEqual([o.seq, o.state, o.agentName, o.replies.map((m) => m.text)], [7001, "settled", "白泽", ["做完了, PR #9"]]);
  } finally {
    await srv.close();
  }
});
