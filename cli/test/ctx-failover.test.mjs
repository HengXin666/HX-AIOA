// hxaioa ctx dispatch 失败换人 (#998 片2): 无额度 / 网络 / 502 / 未确认各一条, 加用尽
import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmed, dispatchWithFailover, failAspects, failCause } from "../src/ctx-failover.mjs";
import { ApiError } from "../src/http.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
// #1929: 可派要按量剩余不少于 1M
const BIG = [{ label: "今日额度", used: 0, limit: 8_000_000, unit: "token" }];
const A = (agentId, name, left, extra = {}) => ({ gateway: "gw1", gatewayName: "VPS", agentId, name, groupId: "g1", busy: false, quotaLeft: left, quotaMeters: BIG, ...extra });
const LIST = [A("bot1", "甲", 0), A("bot2", "乙", 30), A("bot3", "丙", 80), A("bot4", "丁", 90, { busy: true }), A("bot5", "戊", 99, { groupId: "g2" })];
const OK = (a) => ({ body: { room: "1" }, res: { grant: { id: `ctx_${a.agentId}`, name: a.name }, delivered: true } });
const fail = (status, msg, data) => new ApiError(status, msg, data);

async function go(errs, { confirm = 0, p = {} } = {}) {
  const sent = [];
  const logs = [];
  const send = async (a) => {
    sent.push(a.agentId);
    const e = errs[sent.length - 1];
    if (e) throw e;
    return OK(a);
  };
  const r = await dispatchWithFailover(p, LIST[0], { send, confirm, log: (s) => logs.push(s), list: async () => LIST }).catch((e) => ({ error: e }));
  return { r, sent, logs };
}

test("分类: 像额度的报错是无额度, 别的 409 / 422 是不可派, 403 仅本地是仅本地使用, 502, 连不上是网络, 参数错不归类", () => {
  assert.equal(failCause(fail(409, "服务端-乙 正在议题 #7 干活, 换空闲的")), "blocked", "#2024 选人闸门的 409 不再报无额度");
  assert.equal(failCause(fail(409, "服务端-乙 不可自动派: 额度用完, 换一位")), "quota", "原话说额度的照算无额度");
  assert.equal(failCause(fail(422, "工作区没接上, 没接人")), "blocked");
  assert.equal(failCause(fail(403, "账号 x 已标记仅本地使用（本地锁定/本地使用中），禁止远程调度", { code: "account_locked_local_only" })), "local", "#2024 换到仅本地使用的换下一个, 不整条停");
  assert.equal(failCause(fail(402, "Payment Required")), "quota", "#1158 网关原样带回的 402");
  assert.equal(failCause(fail(429, "Too Many Requests")), "quota");
  assert.equal(failCause(fail(400, "账号额度用完了")), "quota");
  assert.equal(failCause(fail(502, "网关挂了")), "502");
  assert.equal(failCause(fail(0, "连不上服务端: timeout", { network: true })), "network");
  assert.equal(failCause(fail(0, "缺少 --room")), undefined);
  assert.equal(failCause(fail(403, "没有 dispatch 权限")), undefined);
});

test("无额度: 换同组不忙剩得最多的 (丙), 打印 已换 丙 原因 无额度", async () => {
  const { r, sent, logs } = await go([fail(409, "额度用完")]);
  assert.deepEqual(sent, ["bot1", "bot3"]);
  assert.equal(r.agent.name, "丙");
  assert.equal(r.attempts, 2);
  assert.match(logs[0], /^已换 丙 \(gw1\/bot3\), 原因: 无额度 \(甲\)/);
});

test("仅本地使用 (403) 与不可派 (409): 直接换下一个, 原因照实写", async () => {
  const local = await go([fail(403, "已标记仅本地使用", { code: "account_locked_local_only" })]);
  assert.deepEqual(local.sent, ["bot1", "bot3"]);
  assert.match(local.logs[0], /原因: 仅本地使用 \(甲\)/);
  const busy = await go([fail(409, "甲 正在群里干活, 换空闲的")]);
  assert.match(busy.logs[0], /原因: 不可派 \(甲\)/);
});

test("网络: 先原样重试一次, 再失败才换人", async () => {
  const net = fail(0, "连不上服务端: timeout", { network: true });
  const once = await go([net]);
  assert.deepEqual(once.sent, ["bot1", "bot1"]);
  assert.match(once.logs[0], /甲 网络, 原样重试第 1 次/);
  const twice = await go([net, net]);
  assert.deepEqual(twice.sent, ["bot1", "bot1", "bot3"]);
  assert.match(twice.logs[1], /已换 丙 .*原因: 网络/);
});

test("502: 重试一次后换人", async () => {
  const { r, sent, logs } = await go([fail(502, "Bad Gateway"), fail(502, "Bad Gateway")]);
  assert.deepEqual(sent, ["bot1", "bot1", "bot3"]);
  assert.equal(r.agent.agentId, "bot3");
  assert.match(logs.at(-1), /原因: 502/);
});

test("用尽: 次数到上限报卡点; 同组没人可换也报卡点; 不归类的错原样抛", async () => {
  const q = fail(409, "额度用完");
  const all = await go([q, q, q]);
  assert.deepEqual(all.sent, ["bot1", "bot3", "bot2"]);
  assert.match(all.r.error.message, /派活卡住: 试了 3 次都没成, 最后原因 无额度/);
  assert.match(all.r.error.message, /甲: 无额度[\s\S]*丙: 无额度[\s\S]*乙: 无额度/);
  const solo = [A("bot1", "甲", 0), A("bot5", "戊", 99, { groupId: "g2" })];
  const lone = await dispatchWithFailover({}, solo[1], { send: async () => { throw q; }, list: async () => solo }).catch((e) => e);
  assert.match(lone.message, /戊 无额度, 没有空闲且有额度的可换/);
  const bad = await go([fail(403, "没有权限")]);
  assert.equal(bad.r.error.message, "没有权限");
  assert.deepEqual(bad.sent, ["bot1"]);
});

test("切点 agent.dispatch.fail: 插件可条件短路改去向, 其余照 core", async () => {
  failAspects.push(async (i, next) => (i.cause === "quota" ? { to: "gw1/bot2" } : next(i)));
  try {
    const { r } = await go([fail(409, "额度用完")]);
    assert.equal(r.agent.name, "乙");
    const net = await go([fail(502, "x")]);
    assert.deepEqual(net.sent, ["bot1", "bot1"], "非额度仍走 core 的重试");
  } finally {
    failAspects.length = 0;
  }
});

test("未确认: --confirm 秒内群里没它的消息就收回令牌换人; 接手的报到算成", async () => {
  const srv = await fakeServer((r) => {
    if (r.path.startsWith(`${CTX}/messages`)) return { json: { room: "1", head: 9, messages: [{ seq: 9, ts: Date.now(), room: "1", from: "ctx:ctx_bot3", name: "丙", kind: "text", text: "已接入" }] } };
    if (r.method === "POST" && r.path === `${CTX}/grants/ctx_bot1/release`) return { json: { action: "revoke" } };
    return undefined;
  });
  try {
    const { r, sent, logs } = await go([], { confirm: 1, p: { server: srv.base, key: "hxc_t" } });
    assert.deepEqual(sent, ["bot1", "bot3"]);
    assert.equal(r.agent.name, "丙");
    assert.match(logs[0], /原因: 未确认/);
    assert.deepEqual(srv.reqs.find((x) => x.path === `${CTX}/grants/ctx_bot1/release`).body, { action: "revoke" });
  } finally {
    await srv.close();
  }
});

const STREAM = `${CTX}/stream`;
const P = (srv) => ({ server: srv.base, key: "hxc_t" });
const GRANT = { id: "ctx_bot1", name: "开发-甲" };
const joined = (seq) => ({ cursor: seq, room: "1", roomTitle: "群", seq, from: "ctx:ctx_bot1", fromName: "开发-甲", text: "已接入", mentionsMe: false, kind: "text", ts: Date.now() });
const OLD = { json: { room: "1", head: 9, messages: [{ seq: 9, ts: 1, room: "1", from: "u:1", name: "主人", kind: "text", text: "旧的" }] } };

test("--confirm 等报到 (#1044): 先读一次, 再从读到的 head 起只连 1 次 WS, 报到就返回; 到点没报到也只连 1 次", async () => {
  let push = true;
  const srv = await fakeServer((r) => (r.path === `${CTX}/messages` ? OLD : undefined), { ws: true });
  srv.srv.on("ws", () =>
    setTimeout(() => {
      srv.push({ t: "ctx_stream_hello", cursor: 9, head: 9, filter: {}, heartbeatS: 30 });
      if (push) setTimeout(() => srv.push({ t: "ctx_stream", events: [joined(10)], cursor: 10, head: 10 }), 1200);
    }, 50),
  );
  try {
    assert.equal((await confirmed(P(srv), { room: "1" }, GRANT, 20, Date.now())).ok, true);
    const ws = srv.reqs.filter((x) => x.method === "WS");
    assert.equal(ws.length, 1);
    assert.deepEqual(ws[0].query, { cursor: "9", room: "1" });
    assert.equal(srv.reqs.filter((x) => x.path === `${CTX}/messages`).length, 1);
    push = false;
    srv.reqs.length = 0;
    assert.equal((await confirmed(P(srv), { room: "1", topic: 7 }, GRANT, 3, Date.now())).ok, false);
    assert.deepEqual(srv.reqs.map((x) => x.method), ["GET", "WS"]);
  } finally {
    await srv.close();
  }
});

test("--confirm: 报到早于连上流时读到就算; WS 连不上退回长轮询 (wait 不超过剩余秒数)", async () => {
  let early = true;
  const srv = await fakeServer((r) => {
    if (r.path === `${CTX}/messages`) return early ? { json: { head: 10, messages: [joined(10)] } } : OLD;
    if (r.path === STREAM) return { json: { events: [joined(10)], cursor: 10, head: 10 } };
    return undefined;
  });
  try {
    assert.equal((await confirmed(P(srv), { room: "1" }, GRANT, 20, Date.now())).ok, true);
    assert.equal(srv.reqs.length, 1);
    early = false;
    assert.equal((await confirmed(P(srv), { room: "1" }, GRANT, 20, Date.now())).ok, true);
    const poll = srv.reqs.filter((x) => x.path === STREAM && x.method === "GET");
    assert.equal(poll.length, 1);
    assert.equal(poll[0].query.cursor, "9");
    assert.ok(Number(poll[0].query.wait) <= 20, poll[0].query.wait);
  } finally {
    await srv.close();
  }
});

// #1053: 服务端在同一条流上推它的操作状态 (ctx_op): failed 立即结束并带服务端原因, switching 顺延报到窗口
const op = (state, extra = {}) => ({ t: "ctx_op", event: { kind: "op_state", op: "dispatch", seq: 10, room: "1", agent: GRANT.id, agentName: GRANT.name, state, ts: Date.now(), text: `[派活] ${GRANT.name} #10 ${state}`, ...extra } });

test("--confirm: 流里来了它的 op_state failed, 不等窗口到点, 立即返回未确认并带服务端原因; 别人的不算", async () => {
  const srv = await fakeServer((r) => (r.path === `${CTX}/messages` ? OLD : undefined), { ws: true });
  srv.srv.on("ws", () =>
    setTimeout(() => {
      srv.push({ t: "ctx_stream_hello", cursor: 9, head: 9, filter: {}, heartbeatS: 30 });
      srv.push({ ...op("failed", { reason: "no_quota" }), event: { ...op("failed").event, agent: "ctx_other" } });
      setTimeout(() => srv.push(op("failed", { reason: "ip", rotations: 3, text: "[派活] 开发-甲 #10 失败: IP 被拦 (已换 3 次)" })), 100);
    }, 50),
  );
  try {
    const t0 = Date.now();
    const c = await confirmed(P(srv), { room: "1" }, GRANT, 20, Date.now());
    assert.equal(c.ok, false);
    assert.equal(c.op.reason, "ip");
    assert.ok(Date.now() - t0 < 5000, `秒级返回, 用了 ${Date.now() - t0} 毫秒`);
  } finally {
    await srv.close();
  }
});

test("--confirm: 流里来了它的 op_state unacked (网关收下 90 秒没开始), 不再等, 返回未确认", async () => {
  const srv = await fakeServer((r) => (r.path === `${CTX}/messages` ? OLD : undefined), { ws: true });
  srv.srv.on("ws", () =>
    setTimeout(() => {
      srv.push({ t: "ctx_stream_hello", cursor: 9, head: 9, filter: {}, heartbeatS: 30 });
      srv.push(op("unacked", { text: "[派活] 开发-甲 #10 网关收下 90 秒还没开始" }));
    }, 50),
  );
  try {
    const t0 = Date.now();
    const c = await confirmed(P(srv), { room: "1" }, GRANT, 20, Date.now());
    assert.equal(c.ok, false);
    assert.equal(c.op.state, "unacked");
    assert.ok(Date.now() - t0 < 5000, `秒级返回, 用了 ${Date.now() - t0} 毫秒`);
  } finally {
    await srv.close();
  }
});

test("--confirm: switching 算还在送, 窗口顺延到 retryAt 之后, 顺延期间报到仍算确认", async () => {
  const srv = await fakeServer((r) => (r.path === `${CTX}/messages` ? OLD : undefined), { ws: true });
  srv.srv.on("ws", () =>
    setTimeout(() => {
      srv.push({ t: "ctx_stream_hello", cursor: 9, head: 9, filter: {}, heartbeatS: 30 });
      srv.push(op("switching", { retryAt: Date.now() + 2000, rotations: 1 }));
      // 原窗口 1 秒早过了, 顺延后 2.5 秒报到
      setTimeout(() => srv.push({ t: "ctx_stream", events: [joined(10)], cursor: 10, head: 10 }), 2500);
    }, 50),
  );
  try {
    const c = await confirmed(P(srv), { room: "1" }, GRANT, 1, Date.now());
    assert.equal(c.ok, true);
  } finally {
    await srv.close();
  }
});

// #1929 主人原话: 指定谁就该是谁; 点名的人没接成原样报, 不换别人, 也只发一次
test("命令行: ctx dispatch 点名的无额度不换人, 退出码 1 写明点名不换人", async () => {
  const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: [], expires: 1_800_000_000_000, head: 1 };
  const srv = await fakeServer((r) => {
    if (r.path === `${CTX}/me`) return { json: ME };
    if (r.path.startsWith(`${CTX}/agents`)) return { json: { agents: LIST } };
    if (r.method === "POST" && r.path === `${CTX}/dispatch-bridge`) return { status: 409, json: { error: "额度用完" } };
    return undefined;
  });
  const dir = home();
  try {
    assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
    const d = await run(dir, srv.base, ["ctx", "dispatch", "甲", "--room", "1", "--name", "开发-丙", "--cid", "job-1"]);
    assert.equal(d.code, 1);
    assert.match(d.stderr, /点名的 甲 无额度; 点名不换人/);
    assert.doesNotMatch(d.stderr, /已换/);
    const posts = srv.reqs.filter((x) => x.path === `${CTX}/dispatch-bridge`).map((x) => x.body);
    assert.deepEqual(posts.map((x) => [x.agentId, x.auto]), [["bot1", undefined]], "只发给点名的人, 不带 auto");
  } finally {
    await srv.close();
  }
});

test("命令行: 502 原样重试同一个 Agent 沿用同一 cid", async () => {
  const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: [], expires: 1_800_000_000_000, head: 1 };
  let n = 0;
  const srv = await fakeServer((r) => {
    if (r.path === `${CTX}/me`) return { json: ME };
    if (r.path.startsWith(`${CTX}/agents`)) return { json: { agents: LIST } };
    if (r.method === "POST" && r.path === `${CTX}/dispatch-bridge`) return ++n === 1 ? { status: 502, json: { error: "Bad Gateway" } } : { json: { grant: { id: "ctx_n", name: "开发-甲" }, delivered: true } };
    return undefined;
  });
  const dir = home();
  try {
    assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
    const d = await run(dir, srv.base, ["ctx", "dispatch", "甲", "--room", "1", "--name", "开发-甲"]);
    assert.equal(d.code, 0, d.stderr);
    assert.match(d.stderr, /甲 502, 原样重试第 1 次/);
    const posts = srv.reqs.filter((x) => x.path === `${CTX}/dispatch-bridge`).map((x) => x.body);
    assert.equal(posts.length, 2);
    assert.equal(posts[0].agentId, posts[1].agentId);
    assert.equal(posts[0].cid, posts[1].cid);
  } finally {
    await srv.close();
  }
});

// #1158: 402 额度用完不原样重试同一个, 立刻换; 同组没人时换别组空闲有额度的, 剩 0 的不选
test("402: 不重试同一个, 直接换同组剩得最多的", async () => {
  const { r, sent, logs } = await go([fail(402, "网关没送到: 额度用完")]);
  assert.deepEqual(sent, ["bot1", "bot3"]);
  assert.equal(r.attempts, 2);
  assert.match(logs[0], /^已换 丙 .*原因: 无额度 \(甲\)/);
});

test("同组没人可换时换别组空闲有额度的; 剩 0, 忙的不选", async () => {
  const list = [A("bot1", "甲", 50), A("bot2", "乙", 0), A("bot6", "己", 70, { groupId: "g2" }), A("bot7", "庚", 95, { groupId: "g3", busy: true })];
  const sent = [];
  const send = async (a) => {
    sent.push(a.agentId);
    if (sent.length === 1) throw fail(402, "额度用完");
    return OK(a);
  };
  const r = await dispatchWithFailover({}, list[0], { send, list: async () => list });
  assert.deepEqual(sent, ["bot1", "bot6"]);
  assert.equal(r.agent.name, "己");
});

test("#1158 换人先给已接入 (AIOA使用中 下) 的, 哪怕别组剩得少", async () => {
  const list = [A("bot1", "甲", 50), A("bot2", "乙", 90), A("bot8", "辛", 20, { groupId: "g9", attached: true })];
  const sent = [];
  const send = async (a) => {
    sent.push(a.agentId);
    if (sent.length === 1) throw fail(402, "额度用完");
    return OK(a);
  };
  const r = await dispatchWithFailover({}, list[0], { send, list: async () => list });
  assert.deepEqual(sent, ["bot1", "bot8"]);
  assert.equal(r.agent.name, "辛");
});
