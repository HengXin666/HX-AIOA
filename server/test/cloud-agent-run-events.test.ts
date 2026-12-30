import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, CTX_BRIDGE_START_MS, CTX_OP_KIND, CTX_OP_UNACKED_MS, cloudRunFailOf, cloudRunQuotaOf, ctxMention, type CtxGrantTarget, type CtxOpState, type EventInput, type MsgCard, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { TIMER_BRIDGE, fireBridge, preWatchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { runEvent } from "../src/cloud-agent/hook-events";
import { CloudAgentService } from "../src/cloud-agent/service";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook } from "../src/cloud-agent/webhook";
import { CtxService } from "../src/ctx/service";
import { quotaOutUntil } from "../src/ctx/quota-out";
import { CTX_STREAM_TAG } from "../src/ctx/stream";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";

// #1055: 网关 run.started = 真正送达 (delivered 一次), run.failed = 失败带原因并落定回合卡, 订了运行事件的网关 90 秒没回音推 unacked; 旧网关注册退回只订完成事件
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const tick = () => new Promise((r) => setTimeout(r, 20));

function setup(runEvents = true) {
  const t = chatCore([ISSUER]);
  const socks: WebSocket[] = [];
  const host = { acceptWebSocket: (ws: WebSocket) => void socks.push(ws), getWebSockets: (tag?: string) => (tag === CTX_STREAM_TAG ? socks : []) };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const store = new WatchStore<BridgeWatch>();
  const alarms: Record<string, number | undefined> = {};
  const pctx = { core: () => t.core, timers: { set: async (k: string, at: number) => void (alarms[k] = at), clear: async (k: string) => void delete alarms[k] } } as never;
  let n = 0;
  // 发送切点: 像云 Agent 插件一样发出后登记 pre 行
  const gateway = {
    plugin: "test",
    run: async () => {
      const mid = `m${++n}`;
      await preWatchBridge(store, pctx, { uid: ISSUER, gateway: "gw", mid, agentId: "a1", accountId: "acc", projectId: "p1", runEvents });
      return { accountId: "acc", projectId: "p1", messageId: mid };
    },
  };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {}, touch() {} }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const issue = async (name: string, perms: ("read" | "send")[], target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: target ? "cloud-user" : "local", name, ...(target ? { product: "hark" } : {}), scope: target ? { kind: "room", channel: G1 } : { kind: "workspace", id: WS }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  const watch = (gid: string) => {
    const frames: { t: string; event: CtxOpState }[] = [];
    host.acceptWebSocket({ send: (x: string) => void frames.push(JSON.parse(x)), close() {}, deserializeAttachment: () => ({ ctx: gid, stream: {} }) } as unknown as WebSocket);
    return () => frames.filter((f) => f.t === "ctx_op").map((f) => f.event);
  };
  const say = async (id: string, text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const sentRow = (mid: string) => ({ gateway: "gw", messageId: mid, agentId: "a1", agentName: "Hark", accountId: "acc", projectId: "p1", text: "转发", at: Date.now(), status: "running" });
  const finished: string[] = [];
  const svc = { uid: ISSUER, sentOf: (_g: string, mid: string) => sentRow(mid), messages: async () => [], finishRun: (_g: string, mid: string, st: string) => void finished.push(`${mid}:${st}`), markHook() {} };
  const hub = { bridges: store, ctx: pctx };
  const ev = (body: Record<string, unknown>) => runEvent(svc as never, hub as never, t.core as never, "gw", { replyTo: "m1", ...body }, Date.now());
  const reply = (body: Record<string, unknown>) => bridgeHook(svc as never, hub as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", ...body }, sentRow("m1"));
  // 回合卡; 落定时另发的回执 (#1209) 不算
  const mine = (id: string) => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${id}` && e.kind === "event" && !!e.data.card);
  return { ...t, ctx, issue, watch, say, wstore: store, alarms, ev, reply, mine, finished, fire: (at: number) => fireBridge(() => svc as never, store, pctx, at) };
}

test("协议: 原因映射 (Hark 403 归 IP), quota 归一, 切点登记", () => {
  const m = (reason: "upstream_unreachable" | "quota_limit" | "auth" | "other", error = "x") => cloudRunFailOf({ reason, error }).reason;
  assert.deepEqual([m("upstream_unreachable"), m("upstream_unreachable", "hark_forbidden: egress refused"), m("upstream_unreachable", "HTTP 403"), m("quota_limit"), m("auth"), m("other")], ["network", "ip", "ip", "no_quota", "auth", "send_fail"]);
  assert.equal(cloudRunFailOf({ reason: "quota_limit", error: "  daily  cap " }).text, "上游额度用完: daily cap");
  assert.deepEqual(cloudRunQuotaOf({ used: 100, total: 100, resetAt: 1_800_000_000_000 }), { used: 100, total: 100, resetAt: 1_800_000_000_000 });
  assert.deepEqual(cloudRunQuotaOf({ used: 5, total: 10, resetAt: null }), { used: 5, total: 10 });
  assert.equal(cloudRunQuotaOf(null), undefined);
  assert.equal(AOP_POINTS["cloud-agent.run.fail"].run, "server");
});

test("run.started: 推一次 delivered (上游已开始), 卡上写动态; 之后首条回复不再推 delivered; 90 秒不再醒", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("派活脚本", ["read", "send"]);
  const ops = t.watch(me);
  const seq = await t.say(hark, "@Hark 修一下");
  const sentAt = t.wstore.list()[0]!.seen;
  assert.equal(t.alarms[TIMER_BRIDGE], sentAt + CTX_OP_UNACKED_MS, "订了运行事件: 90 秒醒一次看有没有开始");
  await t.ev({ type: "run.started" });
  await t.ev({ type: "run.started" });
  assert.ok(t.alarms[TIMER_BRIDGE]! > sentAt + CTX_OP_UNACKED_MS, "开始了就不再 90 秒醒");
  assert.match(JSON.stringify((t.mine(hark)[0]!.data.card as MsgCard).face), /上游已开始/, "回合卡写上游已开始");
  assert.equal(await t.reply({ status: "done", messageId: "r1", preview: "好" }), true);
  await tick();
  const got = ops();
  assert.deepEqual(got.map((o) => o.state), ["forwarded", "delivered"], "重复的 run.started 与首条回复都不再推 delivered");
  assert.equal(got[1]!.text, `[派活] Hark #${seq} 已送达 (上游已开始)`);
  await t.ev({ type: "run.started" });
  assert.equal(ops().length, 2, "回复之后迟到的 run.started 忽略");
});

test("run.failed: 推 failed 带映射原因与额度, 回合卡落定出错; 随后的 message.completed error 不回退也不重复推; 之后的 run.started 忽略", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("派活脚本", ["read", "send"]);
  const ops = t.watch(me);
  const seq = await t.say(hark, "@Hark 修一下");
  await t.ev({ type: "run.failed", reason: "quota_limit", error: "daily cap", quota: { used: 100, total: 100, resetAt: null } });
  assert.equal(t.wstore.list().length, 0, "盯梢行丢掉, 不再醒");
  assert.equal(t.ctx.store.bridgeOf(hark, seq)!.state, "failed");
  const card = t.mine(hark).at(-1)!.data.card as MsgCard;
  assert.equal(card.state, "error");
  assert.match(JSON.stringify(card), /上游额度用完: daily cap/);
  assert.deepEqual(t.finished, ["m1:error"], "插件里的发送也标出错");
  assert.equal(await t.reply({ status: "error", error: "upstream failed" }), true);
  await t.ev({ type: "run.started" });
  await tick();
  const got = ops();
  assert.deepEqual(got.map((o) => [o.state, o.reason]), [["forwarded", undefined], ["failed", "no_quota"]]);
  assert.deepEqual(got[1]!.quota, { used: 100, total: 100 });
  assert.match(got[1]!.text, /失败: 额度不足 \(已用 100\/100\)$/);
  assert.equal(t.ctx.store.bridgeOf(hark, seq)!.state, "failed", "不回退");
});

test("Hark 出口 403 报成 upstream_unreachable: 原因是 ip", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("派活脚本", ["read", "send"]);
  const ops = t.watch(me);
  await t.say(hark, "@Hark 修一下");
  await t.ev({ type: "run.failed", reason: "upstream_unreachable", error: "hark_forbidden" });
  await tick();
  assert.deepEqual(ops().map((o) => o.reason), [undefined, "ip"]);
});

test("unacked: 订了运行事件的网关 90 秒没回音推一次 (非终态), 回到等回调的时限; 旧网关不推, 照旧首条回复才 delivered", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const me = await t.issue("派活脚本", ["read", "send"]);
  const ops = t.watch(me);
  const seq = await t.say(hark, "@Hark 修一下");
  const at = t.alarms[TIMER_BRIDGE]!;
  await t.fire(at);
  await tick();
  assert.deepEqual(ops().map((o) => o.state), ["forwarded", "unacked"]);
  assert.equal(ops()[1]!.text, `[派活] Hark #${seq} 网关收下 90 秒还没开始`);
  assert.equal(t.ctx.store.bridgeOf(hark, seq)!.state, "forwarded", "非终态, 转发记录不动");
  assert.ok(t.alarms[TIMER_BRIDGE]! > at && t.alarms[TIMER_BRIDGE]! < at + CTX_BRIDGE_START_MS, "只多醒这一次, 下一次在开工确认截止 (#1266)");
  await t.ev({ type: "run.started" });
  await tick();
  assert.deepEqual(ops().map((o) => o.state), ["forwarded", "unacked", "delivered"], "之后开始了照样送达");

  const old = setup(false);
  const h2 = await old.issue("Hark", ["read"], TARGET);
  const m2 = await old.issue("派活脚本", ["read", "send"]);
  const o2 = old.watch(m2);
  await old.say(h2, "@Hark 修一下");
  const wake = old.alarms[TIMER_BRIDGE]!;
  assert.ok(wake > Date.now() + CTX_BRIDGE_START_MS - 60_000 && wake <= Date.now() + CTX_BRIDGE_START_MS, "旧网关: 不推 unacked, 只在开工确认截止醒 (#1266)");
  assert.equal(await old.reply({ status: "done", messageId: "r1", preview: "好" }), true);
  await tick();
  assert.deepEqual(o2().map((o) => [o.state, o.via]), [["forwarded", undefined], ["delivered", "reply"]]);
});

// 注册: 假网关, legacy 时 events 含运行事件回 400 invalid_events
function fakeGateway(legacy: boolean) {
  const calls: { method: string; path: string; body?: any }[] = [];
  const hooks: { id: string; url: string; events: string[]; secret: string }[] = [];
  const bad = () => Response.json({ ok: false, error: { code: "invalid_events", message: "unknown event run.started" } }, { status: 400 });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });
    const runAsked = Array.isArray(body?.events) && body.events.some((e: string) => e !== "message.completed");
    if (path === "/health" || path === "/workspace") return Response.json({ ok: true, workspace: { bots: [] } });
    if (method === "GET" && path === "/webhooks") return Response.json({ ok: true, webhooks: hooks.map(({ secret: _s, ...h }) => h) });
    if (method === "POST" && path === "/webhooks") {
      if (legacy && runAsked) return bad();
      const h = { id: `wh_${hooks.length + 1}`, url: body.url, events: body.events, secret: "sec" };
      hooks.push(h);
      return Response.json({ ok: true, ...h });
    }
    const h = hooks.find((x) => path === `/webhooks/${x.id}`);
    if (method === "PATCH" && h) {
      if (legacy && runAsked) return bad();
      if (body.events) h.events = body.events;
      return Response.json({ ok: true, ...h });
    }
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  return { calls, hooks, fetch: fetch as typeof globalThis.fetch };
}
const env = { TOKEN_SECRET: "s3cret" } as never;
async function gw(legacy: boolean) {
  const g = fakeGateway(legacy);
  const sql = memSql();
  const s = new CloudAgentService(env, sql, "t_gateway", g.fetch, "t_sent", "t_delivery", "u1");
  const { id } = await s.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  g.calls.length = 0;
  return { ...g, sql, s, id };
}

test("注册: 新网关一次订三种; 旧网关回 400 invalid_events 退回只订完成事件并记住, 不推 unacked", async () => {
  const fresh = await gw(false);
  assert.equal((await fresh.s.setNotify(fresh.id, true, "https://aioa.example.com", 1000)).runEvents, true);
  assert.deepEqual(fresh.hooks[0]!.events, ["message.completed", "run.started", "run.failed"]);
  assert.equal(fresh.s.runEvents(fresh.id), true);

  const old = await gw(true);
  const on = await old.s.setNotify(old.id, true, "https://aioa.example.com", 1000);
  assert.deepEqual([on.enabled, on.runEvents], [true, false]);
  assert.deepEqual(old.calls.filter((c) => c.method === "POST").map((c) => c.body.events), [["message.completed", "run.started", "run.failed"], ["message.completed"]]);
  assert.equal(old.s.runEvents(old.id), false);
  old.calls.length = 0;
  await old.s.ensureNotify("https://aioa.example.com", 10_000_000);
  assert.equal(old.calls.length, 0, "记住了不支持, 自动检查不再问");
});

test("注册: #1055 前已注册的回调在下一次检查时 PATCH 补订; 旧网关 PATCH 被拒记成不支持; 再存开关会再问", async () => {
  const g = await gw(false);
  await g.s.setNotify(g.id, true, "https://aioa.example.com", 1000);
  g.hooks[0]!.events = ["message.completed"];
  g.sql.exec(`UPDATE t_gateway SET hook_run = NULL, hook_at = 0`), (g.s = new CloudAgentService(env, g.sql, "t_gateway", g.fetch, "t_sent", "t_delivery", "u1")); // 直接写表后换实例 (#1572)
  assert.equal(g.s.notifyState(g.id).runEvents, undefined, "没问过不写");
  g.calls.length = 0;
  await g.s.ensureNotify("https://aioa.example.com", 10_000_000);
  assert.deepEqual(g.calls.map((c) => [c.method, c.path, c.body]), [["PATCH", `/webhooks/${g.hooks[0]!.id}`, { events: ["message.completed", "run.started", "run.failed"] }]]);
  assert.equal(g.s.runEvents(g.id), true);

  const old = await gw(true);
  await old.s.setNotify(old.id, true, "https://aioa.example.com", 1000);
  old.sql.exec(`UPDATE t_gateway SET hook_run = NULL, hook_at = 0`), (old.s = new CloudAgentService(env, old.sql, "t_gateway", old.fetch, "t_sent", "t_delivery", "u1")); // 直接写表后换实例 (#1572)
  await old.s.ensureNotify("https://aioa.example.com", 10_000_000);
  assert.equal(old.s.notifyState(old.id).runEvents, false);
  // 再存一次开关会再问 (网关可能升级了)
  old.calls.length = 0;
  await old.s.setNotify(old.id, true, "https://aioa.example.com", 10_000_001);
  assert.deepEqual(old.calls.map((c) => c.method), ["PATCH"]);
});

test("已回过的回合, 网关 30 分钟 interrupted 迟到 (#1266): 按已回复落定, 不再挂超时出错, 不发出错回执", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const seq = await t.say(hark, "@Hark 先停着待命");
  t.ctx.store.bridgeDone(t.ctx.store.bridgeOf(hark, seq)!, "watching", "");
  await t.ev({ type: "run.failed", reason: "other", error: "超过 30 分钟仍未回完" });
  assert.equal(t.ctx.store.bridgeOf(hark, seq)!.state, "replied", "回合按已回复落定");
  const texts = (await t.core.store.since(0, 200)).map((e) => JSON.stringify(e.data));
  assert.ok(!texts.some((x) => x.includes("超过 30 分钟仍未回完")), "卡上不写这条假失败");
  assert.ok(!texts.some((x) => x.includes("Hark 出错")), "不发出错回执");
  await t.ev({ type: "run.failed", reason: "quota_limit", error: "daily cap" });
  assert.equal(t.ctx.store.bridgeOf(hark, seq)!.state, "replied", "已落定的再来失败也不动");
});

test("#2403 盯梢中途额度用完 (run.failed quota_limit): 回合落定出错不当已完成, 按额度用完处理 (#877 移出可派并交接)", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], { ...TARGET, agentId: "a2403" });
  const seq = await t.say(hark, "@Hark 做到一半");
  t.ctx.store.bridgeDone(t.ctx.store.bridgeOf(hark, seq)!, "watching", "");
  assert.equal(quotaOutUntil(ISSUER, "gw", "a2403"), undefined);
  await t.ev({ type: "run.failed", reason: "quota_limit", error: "daily cap" });
  assert.equal(t.mine(hark).at(-1)!.data.card!.state, "error", "不当已完成");
  assert.ok(quotaOutUntil(ISSUER, "gw", "a2403"), "记成额度用完, 人员池与派活不再选它, 交接走 quotaFailed");
});
