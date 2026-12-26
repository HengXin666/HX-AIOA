import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_START_MS, CTX_BRIDGE_TIMEOUT_MS, BRIDGE_REASON, ctxBridgeTurnOpen, ctxBridgeWork, ctxMention, ctxWorkOf, type CloudMessage, type CtxGrantTarget, type EventInput, type MentionDeliveries, type MsgCard, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { eventText } from "../src/event-text";
import { BRIDGE_PUSH_POLL_MS, TIMER_BRIDGE, bridgeSeed, fireBridge, preWatchBridge, unstartedRecheck, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook, bridgeLate } from "../src/cloud-agent/webhook";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { failRows } from "../src/ctx/dispatch-fail";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #1266: @ 后没开工不再挂 31 分钟假在做: 开工确认截止问一次会话, 不在跑判失败写原因, 回执带原因
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const tick = () => new Promise((r) => setTimeout(r, 20));

function setup() {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  let n = 0;
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  Object.assign(t.core, { presence: { ...t.core.presence, touch: () => undefined } });
  const grant = async () => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: TARGET });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  // 派活的 Agent (#1784): 回执只给它
  const agent = async () => {
    const r = await ctx.store.issue(ISSUER, { kind: "local", name: "PM", scope: { kind: "room", channel: G1 }, perms: ["read", "send", "listen"], mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  const say = async (id: string, text: string, from?: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] }, from ? { hop: 1 } : {});
    const src = from ? { source: { id: ctxMention(from), name: "PM", type: "ctx" } } : { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER };
    const ev = await t.core.pipeline.fromInput(input, src as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const status = async (seq: number) => ((await call(t.core, CTX_GRANT_ROUTES, memberWho(PEER), "GET", `/api/v1/chats/${G1}/mentions/${seq}`)).body as MentionDeliveries).items;
  const store = new WatchStore<BridgeWatch>();
  const alarms: Record<string, number | undefined> = {};
  const pctx = { core: () => t.core, timers: { set: async (k: string, at: number) => void (alarms[k] = at), clear: async (k: string) => void delete alarms[k] } } as never;
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", text: string, running = false) => msgs.push(normalizeMessage({ id, role, text, createdAt: msgs.length + 1, ...(running ? { toolCalls: [{ name: "web_search", status: "running" }] } : {}) }));
  const svc = { uid: ISSUER, messages: async () => msgs };
  const hub = { bridges: store, ctx: pctx, of: () => svc };
  const sent = { messageId: "m1", agentId: "a1", accountId: "acc", projectId: "p1", text: "转发" };
  const hook = (body: Record<string, unknown>) => bridgeHook(svc as never, hub as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", ...body }, sent);
  // 回合卡; 落定时另发的回执 (#1209) 不算
  const mine = (id: string) => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${id}` && e.kind === "event" && !!e.data.card);
  const work = (now = Date.now()) => ctx.workEntries(G1).map((e) => ctxWorkOf(e, now));
  return { ...t, agent, ctx, grant, say, status, wstore: store, alarms, pctx, add, msgs, svc, hook, mine, work, fire: (at: number) => fireBridge(() => svc as never, store, pctx, at, (w) => bridgeLate(hub as never, t.core as never, w)), hub };
}

// 回执: 单发的一条, 或并进回合卡的 (#1784, data.rcpt)
const texts = async (t: ReturnType<typeof setup>) => (await t.core.store.since(0, 200)).filter((e) => e.mentions?.length && e.source?.id.startsWith("ctx:") && (e.data?.rcpt || (e.reply && !e.data?.card))).map(eventText);

test("@ 后没开工: 开工确认截止问一次会话, 上游不在跑就判失败, 原因进转发记录, 发事的人收到带原因的回执", async () => {
  const t = setup();
  const hark = await t.grant();
  const pm = await t.agent();
  const seq = await t.say(hark, "@Hark 帮我修个 bug", pm);
  const t0 = t.ctx.store.bridgeOf(hark, seq)!.at;
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1", runEvents: true }, t0);
  t.add("m1", "user", "转发");
  // 90 秒推 unacked (非终态), 下一次醒在开工确认截止
  await t.fire(t.alarms[TIMER_BRIDGE]!);
  assert.equal(t.alarms[TIMER_BRIDGE], t0 + CTX_BRIDGE_START_MS, "unacked 之后等到开工确认截止, 不等 31 分钟");
  assert.equal(t.ctx.store.bridgeOf(hark, seq)!.state, "forwarded");
  await t.fire(t0 + CTX_BRIDGE_START_MS);
  const row = t.ctx.store.bridgeOf(hark, seq)!;
  assert.deepEqual([row.state, row.reason], ["failed", BRIDGE_REASON.unstarted]);
  assert.ok(t0 + CTX_BRIDGE_START_MS < t0 + CTX_BRIDGE_TIMEOUT_MS);
  const receipt = (await texts(t)).find((x) => x.includes("出错"));
  assert.ok(receipt, "派活的 Agent 收到回执");
  assert.match(receipt!, /原因: @ 后 5 分钟没开工/);
  assert.equal(t.wstore.list().length, 0, "盯梢行收掉, 不再醒");
});

test("开工确认时上游在跑: 按开工续等, 不判失败", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 跑个长任务");
  const t0 = t.ctx.store.bridgeOf(hark, seq)!.at;
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, t0);
  assert.equal(t.alarms[TIMER_BRIDGE], t0 + CTX_BRIDGE_START_MS, "旧网关没有运行事件也在开工确认截止醒");
  t.add("m1", "user", "转发");
  t.add("r0", "assistant", "", true);
  await t.fire(t0 + CTX_BRIDGE_START_MS);
  assert.equal(t.ctx.store.bridgeOf(hark, seq)!.state, "forwarded");
  assert.equal(t.wstore.list()[0]?.acked, true);
  assert.ok(!(await texts(t)).some((x) => x.includes("出错")));
});

test("明确拒绝接活: 回合按失败落定, 原因写拒绝接活, 回执是出错带原因", async () => {
  const t = setup();
  const hark = await t.grant();
  const pm = await t.agent();
  const seq = await t.say(hark, "@Hark 帮我修个 bug", pm);
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, Date.now());
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "抱歉, 接不了外部派下来的活");
  assert.equal(await t.hook({ status: "done", messageId: "r1" }), true);
  await t.ctx.bridgeEnd("gw", "m1");
  const row = t.ctx.store.bridgeOf(hark, seq)!;
  assert.equal(row.state, "failed");
  assert.match(row.reason, /拒绝接活/);
  assert.match((await texts(t)).find((x) => x.includes("出错")) ?? "", /原因: 它回复拒绝接活/);
});

// #1294: 落定出错分四类记进派活没接成, 拒接的原话链到它的回合卡
const decline = async (reply: string) => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 帮我修个 bug");
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, Date.now());
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", reply);
  await t.hook({ status: "done", messageId: "r1" });
  await t.ctx.bridgeEnd("gw", "m1");
  return { t, hark, seq, rows: failRows(t.core, ISSUER) };
};

test("派活没接成: 策略拒接记一行, 原话链到回合卡, 账号 id 一起记", async () => {
  const { t, hark, seq, rows } = await decline("抱歉, 接不了外部派下来的活");
  assert.equal(rows.length, 1);
  const r = rows[0]!;
  assert.deepEqual([r.kind, r.count, r.gateway, r.agentId, r.accountId, r.room, r.said], ["policy_refused", 1, "gw", "a1", "acc", G1, "抱歉, 接不了外部派下来的活"]);
  assert.equal(r.seq, t.mine(hark)[0]!.seq, "链到它的回合卡");
  assert.ok(r.seq > seq);
});

test("派活没接成: 不走工作区授权的回复归工作区没开, 也改记失败", async () => {
  const { t, hark, seq, rows } = await decline("这个要先开工作区授权才能做, 现在接不了");
  assert.equal(rows[0]?.kind, "no_workspace");
  assert.equal(t.ctx.store.bridgeOf(hark, seq)!.state, "failed");
  assert.match(t.ctx.store.bridgeOf(hark, seq)!.reason, /工作区没开/);
});

test("派活没接成: 超时没开工归超时, 网络失败不计, 同一人同类累加次数", async () => {
  const t = setup();
  const hark = await t.grant();
  for (const [mid, why] of [["m1", BRIDGE_REASON.unstarted], ["m2", "它回复出错 (fetch failed), 可以稍后再 @ 一次"], ["m3", BRIDGE_REASON.stalled]] as const) {
    await t.say(hark, `@Hark 活 ${mid}`);
    await t.ctx.bridgeEnd("gw", mid, "error", undefined, why);
  }
  const rows = failRows(t.core, ISSUER);
  assert.deepEqual(rows.map((r) => [r.kind, r.count]), [["timeout", 2]]);
  assert.equal(rows[0]!.said, BRIDGE_REASON.stalled, "原话是最后一次");
});

// #25885: 截止时这条没开始, 但网关还忙着前一件 (Hark 账号一次跑一件, 新 @ 排在后面): 照工作中续等, 不判没开工; 前一件忙完还是没开始才判
const busyWs = (status: string, activity?: string) => async () => ({ groups: [], accounts: [], agents: [{ id: "a1", name: "a1", groupId: "", accountId: "acc", status, ...(activity ? { activity } : {}) }] });

test("开工确认时网关说它在忙前一件: 不判没开工, 状态行是工作中写排在后面; 下个截止网关闲了还没开始才判没开工", async () => {
  const t = setup();
  const hark = await t.grant();
  const pm = await t.agent();
  const seq = await t.say(hark, "@Hark 做完了吗", pm);
  const t0 = t.ctx.store.bridgeOf(hark, seq)!.at;
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, t0);
  t.add("m1", "user", "转发");
  Object.assign(t.svc, { workspace: busyWs("busy", "正在调用工具: run_subagent") });
  const start = t0 + CTX_BRIDGE_START_MS;
  await t.fire(start);
  const row = t.ctx.store.bridgeOf(hark, seq)!;
  assert.equal(row.state, "forwarded", "不判没开工");
  assert.match(row.live ?? "", new RegExp(BRIDGE_REASON.queued));
  assert.deepEqual(t.work(start).map((w) => w.state), ["working"]);
  assert.match(t.work(start)[0]?.live ?? "", /排在后面 \(网关: 正在调用工具: run_subagent\)/);
  assert.notEqual(t.wstore.list()[0]?.acked, true, "排队不算开工");
  assert.ok(!(await texts(t)).some((x) => x.includes("出错")));
  // 前一件忙完了, 这条还是没开始: 照旧判没开工
  Object.assign(t.svc, { workspace: busyWs("online") });
  const next = t.wstore.list()[0]!.next;
  await t.fire(next);
  await t.fire(t.wstore.list()[0]?.next ?? next);
  const after = t.ctx.store.bridgeOf(hark, seq)!;
  assert.deepEqual([after.state, after.reason], ["failed", BRIDGE_REASON.unstarted]);
});

test("开工确认时同会话更早的回复还在生成: 排在后面, 不判没开工", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 能不能快点");
  const t0 = t.ctx.store.bridgeOf(hark, seq)!.at;
  t.add("m0", "user", "上一件");
  t.add("r0", "assistant", "", true);
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, t0);
  t.add("m1", "user", "转发");
  await t.fire(t0 + CTX_BRIDGE_START_MS);
  const row = t.ctx.store.bridgeOf(hark, seq)!;
  assert.equal(row.state, "forwarded");
  assert.equal(row.live, BRIDGE_REASON.queued);
});

test("开工确认时网关闲且会话里没在跑: 真异常照报没开工", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 修个 bug");
  const t0 = t.ctx.store.bridgeOf(hark, seq)!.at;
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, t0);
  t.add("m1", "user", "转发");
  Object.assign(t.svc, { workspace: busyWs("online") });
  await t.fire(t0 + CTX_BRIDGE_START_MS);
  const row = t.ctx.store.bridgeOf(hark, seq)!;
  assert.deepEqual([row.state, row.reason], ["failed", BRIDGE_REASON.unstarted]);
});

// #25885 续: 追问被网关并进前一件的回合 (回复写完了, 回调记在前一条上): 截止时会话里这条之后已有写完的回复, 按迟到的回调接回群里, 不判没开工
const cardText = (t: ReturnType<typeof setup>, id: string) => JSON.stringify(t.mine(id).map((e) => e.data.card));

test("开工确认时会话里这条之后已有写完的回复 (回调没来): 接回群里开始盯梢, 不判没开工", async () => {
  const t = setup();
  const hark = await t.grant();
  const pm = await t.agent();
  const seq = await t.say(hark, "@Hark 做完了吗", pm);
  const t0 = t.ctx.store.bridgeOf(hark, seq)!.at;
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, t0);
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "做完了, PR #9 已合入");
  await t.fire(t0 + CTX_BRIDGE_START_MS);
  const row = t.ctx.store.bridgeOf(hark, seq)!;
  assert.notEqual(row.state, "failed", "不判没开工");
  assert.match(cardText(t, hark), /PR #9 已合入/, "回复接上回合卡");
  assert.ok(!(await texts(t)).some((x) => x.includes("出错")));
  assert.ok(t.wstore.list().every((x) => !x.pre), "pre 行升成盯梢");
});

test("截止时排在前一件后面, 前一件跑完后回复写在这条之后: 下次问会话接回群里, 不判没开工", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 能不能快点");
  const t0 = t.ctx.store.bridgeOf(hark, seq)!.at;
  t.add("m0", "user", "上一件");
  t.add("r0", "assistant", "", true);
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, t0);
  t.add("m1", "user", "转发");
  await t.fire(t0 + CTX_BRIDGE_START_MS);
  assert.equal(t.ctx.store.bridgeOf(hark, seq)!.live, BRIDGE_REASON.queued);
  // 前一件写完, 网关把追问并进同一回合答了
  t.msgs.splice(1, 1, normalizeMessage({ id: "r0", role: "assistant", text: "上一件好了", createdAt: 2 }));
  t.add("r1", "assistant", "这就加快, 已在跑 CI");
  await t.fire(t.wstore.list()[0]!.next);
  const row = t.ctx.store.bridgeOf(hark, seq)!;
  assert.notEqual(row.state, "failed");
  assert.match(cardText(t, hark), /已在跑 CI/);
  assert.doesNotMatch(cardText(t, hark), /上一件好了/, "前一件的回复不算这条的");
});

test("存量复核: 部署前判没开工的旧行, 会话里有写完的回复就接回群里清异常; 每个存储只交一次", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 追问一下");
  const t0 = t.ctx.store.bridgeOf(hark, seq)!.at;
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, t0);
  t.add("m1", "user", "转发");
  Object.assign(t.svc, { workspace: busyWs("online") });
  await t.fire(t0 + CTX_BRIDGE_START_MS);
  assert.equal(t.ctx.store.bridgeOf(hark, seq)!.state, "failed", "改前判的没开工");
  t.add("r1", "assistant", "追问的答复在这");
  const rows = unstartedRecheck(t.ctx.store.sql);
  assert.equal(rows.length, 1);
  assert.deepEqual(unstartedRecheck(t.ctx.store.sql), [], "只交一次");
  const now = Date.now();
  for (const w of bridgeSeed([], () => ({ uid: ISSUER, agentId: "a1", accountId: "acc", projectId: "p1" }), now, rows)) t.wstore.put(w);
  await t.fire(now);
  const row = t.ctx.store.bridgeOf(hark, seq)!;
  assert.notEqual(row.state, "failed", "异常清掉");
  assert.match(cardText(t, hark), /追问的答复在这/);
});

test("存量复核: 会话里没有回复也没在跑, 照旧是没开工, 不硬清", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 修个 bug");
  const t0 = t.ctx.store.bridgeOf(hark, seq)!.at;
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, t0);
  t.add("m1", "user", "转发");
  Object.assign(t.svc, { workspace: busyWs("online") });
  await t.fire(t0 + CTX_BRIDGE_START_MS);
  const now = Date.now();
  for (const w of bridgeSeed([], () => ({ uid: ISSUER, agentId: "a1", accountId: "acc", projectId: "p1" }), now, unstartedRecheck(t.ctx.store.sql))) t.wstore.put(w);
  await t.fire(now);
  const row = t.ctx.store.bridgeOf(hark, seq)!;
  assert.deepEqual([row.state, row.reason], ["failed", BRIDGE_REASON.unstarted]);
  assert.equal(t.wstore.list().length, 0, "复核行收掉, 不再醒");
});
