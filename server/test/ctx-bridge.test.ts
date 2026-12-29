import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_INIT_VERSION, parseFeed, CTX_BRIDGE_IDLE_MS, CTX_BRIDGE_START_MS, CTX_BRIDGE_PUSH_QUIET_MS, CTX_BRIDGE_QUIET_MS, CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS, MENTION_REASON, agentWorkParts, bridgeFailReason, ctxBridgeWork, ctxMention, ctxWorkOf, type CtxChatBots, type CtxGrantTarget, type CloudMessage, type CtxPerm, type EventInput, type MentionDeliveries, type Project, type CloudAgentSendMedia, type FileRef, type MsgCard, type MsgCardPart, type TurnRecord, TURN_RECORD_NONE } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { BRIDGE_POLL_MS, BRIDGE_PUSH_POLL_MS, TIMER_BRIDGE, bridgeSeed, fireBridge, nudgeBridge, preHeard, preWatchBridge, watchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { WatchStore } from "../src/cloud-agent/watch";
import { eventText } from "../src/event-text";
import type { Principal } from "../src/core";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { liveOf, recordItems, repliesAfter, turnReplies, normalizeMessage } from "../src/cloud-agent/render";
import { CtxService, dropSelfMention } from "../src/ctx/service";
import { isReceipt } from "../src/ctx/receipt";
import { mediaOf } from "../src/files/store";
import { fakeFiles as filesIn } from "./ctx-bridge-files";
import { groupOf } from "../src/store";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

const md = (text: string): MsgCardPart[] => [{ type: "markdown", text }];

// #672: 经网关接入的 Agent 是桥接: 群里 @ 以接入人身份经网关转给它, 回复以它身份发回群
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const tick = () => new Promise((r) => setTimeout(r, 20));

const fakeFiles = (t: { sql: SqlStorage; core: object }) => filesIn(t, G1, PEER);

function setup(fail = false) {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const sent: { uid: string; gateway: string; projectId?: string; text: string; media?: CloudAgentSendMedia[] }[] = [];
  let n = 0;
  const gateway = {
    plugin: "test",
    run: async (x: { uid: string; gateway: string; projectId?: string; text: string; media?: CloudAgentSendMedia[] }) => {
      if (fail) throw new Error("网关离线");
      sent.push(x);
      return { accountId: "acc", projectId: x.projectId, messageId: `m${++n}` };
    },
  };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const grant = async (name: string, perms: CtxPerm[], target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: G1 }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 });
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target, delivered: 1, told: { [target.projectId ?? "@current"]: { v: AGENT_INIT_VERSION } } }); // 接入说明直送到接入目标的对话 (#645), 收过最新版初始化 (#2061 #2350)
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  const say = async (from: string, ids: string[], text: string, more: { file?: FileRef; reply?: number } = {}) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) });
    if (more.file) Object.assign((input as { data: object }).data, { file: more.file });
    if (more.reply) Object.assign(input, { reply: { seq: more.reply, id: "", src: "", text: "" } });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${from}`, name: from, type: "user" }, by: from } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const status = async (who: Principal, seq: number) => ((await call(t.core, CTX_GRANT_ROUTES, who, "GET", `/api/v1/chats/${G1}/mentions/${seq}`)).body as MentionDeliveries).items;
  const touched: string[] = [];
  Object.assign(t.core, { presence: { ...t.core.presence, touch: (room: string) => touched.push(room) } });
  return { ...t, ctx, grant, say, status, sent, touched };
}

test("桥接: 进候选标桥接, 别人 @ 以接入人身份经网关转进它的对话, 回复以它身份发回群并引用, 状态 已转发 → 已回复", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const ro = await t.grant("读报", ["read"]);
  const bots = (await call(t.core, CTX_GRANT_ROUTES, memberWho(PEER), "GET", `/api/v1/chats/${G1}/ctx`)).body as CtxChatBots;
  assert.deepEqual(Object.fromEntries(bots.bots.map((b) => [b.name, [b.mode, b.canMention]])), { Hark: ["bridge", true], 读报: ["readonly", false] }, "网关接入的是桥接能 @, 别人也能");
  const seq = await t.say(PEER, [hark], "@Hark 帮看下这个报错");
  assert.equal(t.sent.length, 1, "转了一条");
  assert.equal(t.sent[0]!.uid, ISSUER, "以接入人的身份 (他的网关)");
  assert.equal(t.sent[0]!.projectId, "p1", "进它接入时的对话");
  assert.match(t.sent[0]!.text, /^u_two 在群「[^」]+」说: 帮看下这个报错$/, "一行, 去掉 @ 它自己, 不加别的话 (#674)");
  assert.deepEqual((await t.status(memberWho(PEER), seq)).map((d) => [d.state, d.reason]), [["forwarded", MENTION_REASON.forwarded]]);
  const before = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).length;
  assert.equal(await t.ctx.bridged("gw", "m1", md("看了, 是空指针"), true), true);
  const msgs = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50);
  assert.equal(msgs.length, before + 1, "群里多一条回复");
  const reply = msgs.find((e) => e.seq > seq)!;
  assert.equal(groupOf(reply), G1);
  assert.equal(reply.source?.id, `ctx:${hark}`, "以它的身份");
  assert.equal(reply.reply?.seq, seq, "引用原 @");
  assert.deepEqual((await t.status(memberWho(PEER), seq)).map((d) => d.state), ["replied"]);
  assert.equal(await t.ctx.bridged("gw", "m_other", md("x"), true), false, "对不上的不接 (照归档)");
  assert.equal(t.sent.length, 1, "回复本身 (它发的) 不再转回去");
  void ro;
});

test("桥接: 网关发不出去与回复出错是失败带原因; 只读的不转; 插话并成一条回复一起标已回复", async () => {
  const down = setup(true);
  const h1 = await down.grant("Hark", ["read"], TARGET);
  const s1 = await down.say(ISSUER, [h1], "@Hark 在吗");
  assert.deepEqual((await down.status(memberWho(ISSUER), s1)).map((d) => [d.state, d.reason]), [["failed", bridgeFailReason("sendFail", "网关离线")]]);
  const t = setup();
  const h = await t.grant("Hark", ["read"], TARGET);
  const ro = await t.grant("读报", ["read"]);
  const a = await t.say(ISSUER, [h, ro], "@Hark @读报 一");
  const b = await t.say(ISSUER, [h], "@Hark 二");
  assert.equal(t.sent.length, 2, "只读的不转");
  assert.deepEqual((await t.status(memberWho(ISSUER), a)).map((d) => d.state), ["forwarded", "failed"]);
  assert.equal(t.ctx.store.bridgeFirst(t.ctx.store.bridgeByMid("gw", "m2")!).mid, "m1", "插话: 回复从最早没回的那次转发起收 (#674)");
  await t.ctx.bridged("gw", "m2", md("一起回了"), true);
  assert.deepEqual((await t.status(memberWho(ISSUER), a)).map((d) => d.state)[0], "replied", "更早还没回的一起标");
  assert.deepEqual((await t.status(memberWho(ISSUER), b)).map((d) => d.state), ["replied"]);
  const c = await t.say(ISSUER, [h], "@Hark 三");
  await t.ctx.bridged("gw", "m3", [], false, "boom");
  assert.deepEqual((await t.status(memberWho(ISSUER), c)).map((d) => [d.state, d.reason]), [["failed", bridgeFailReason("replyFail", "boom")]], "失败带网关给的原因 (#681)");
});

// #681: 桥接 Agent 自己不报状态, 服务端按转发与回调替它维护状态行
const workOf = (t: ReturnType<typeof setup>, now = Date.now()) => t.ctx.workEntries(G1).map((e) => [e.id, e.name, ctxWorkOf(e, now).state, ctxWorkOf(e, now).reason ?? ""]);

test("桥接工作状态: 转发后工作中 (带名字), 回合中不回调仍工作中, 回调 done 后发回首段仍工作中 (盯梢), 盯梢停了才消失", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const before = Date.now();
  await t.say(PEER, [hark], "@Hark 帮看下这个报错");
  assert.deepEqual(workOf(t), [[`ctx:${hark}`, "Hark", "working", ""]], "名字是它在群里的名字, 不是令牌 id");
  assert.ok(t.touched.includes(G1), "推了一帧在线状态");
  const e = t.ctx.workEntries(G1)[0]!;
  assert.ok(e.work!.due! >= before + CTX_BRIDGE_TIMEOUT_MS && e.until === e.work!.due! + CTX_WORK_SHOW_MS, "截止按转发时间 + 31 分钟");
  assert.equal(ctxWorkOf(e, e.work!.due! - 1).state, "working", "回合中它先回一句网关不回调, 到截止前一直工作中");
  const n = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).length;
  await t.ctx.bridged("gw", "m1", md("看了, 是空指针"), true);
  assert.equal(t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).length, n + 1, "同一时机发回合并后的首段");
  assert.deepEqual(workOf(t), [[`ctx:${hark}`, "Hark", "working", ""]], "回调只说明第一条写完, 接着盯会话仍工作中 (#681 方案 A)");
  assert.equal(t.ctx.workEntries(G1)[0]!.work!.due, undefined, "盯梢中没有回调截止, 由服务端停时推帧");
  await t.ctx.bridgeEnd("gw", "m1");
  assert.deepEqual(workOf(t), [], "盯梢停了状态行不再有它");
});

test("桥接工作状态: 回调出错与网关发不出去是出错带原因, 2 分钟后消失; 插话只一行, 截止按最新一次", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  await t.say(ISSUER, [hark], "@Hark 一");
  const first = t.ctx.workEntries(G1)[0]!.work!.due!;
  await new Promise((r) => setTimeout(r, 5));
  await t.say(ISSUER, [hark], "@Hark 二");
  assert.equal(t.ctx.workEntries(G1).length, 1, "插话两次只一行");
  assert.ok(t.ctx.workEntries(G1)[0]!.work!.due! > first, "截止按最新一次转发");
  await t.ctx.bridged("gw", "m2", [], false, "超过 30 分钟仍未回完");
  const reason = bridgeFailReason("replyFail", "超过 30 分钟仍未回完");
  assert.deepEqual(workOf(t), [[`ctx:${hark}`, "Hark", "failed", reason]]);
  assert.ok(t.ctx.workEntries(G1)[0]!.until! <= Date.now() + CTX_WORK_SHOW_MS, "出错只留 2 分钟");
  const down = setup(true);
  const h = await down.grant("Hark", ["read"], TARGET);
  await down.say(ISSUER, [h], "@Hark 在吗");
  assert.deepEqual(workOf(down), [[`ctx:${h}`, "Hark", "failed", bridgeFailReason("sendFail", "网关离线")]], "网关离线: 出错带原因");
});

test("桥接工作状态: 31 分钟没回调是超时 (状态行按 due 自己翻, 投递状态现算), 之后回调来了照常发回; 令牌结束不显示; DO 重启按表重建", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const seq = await t.say(PEER, [hark], "@Hark 跑个长任务");
  const row = t.ctx.store.bridgeOf(hark, seq)!;
  assert.equal(ctxWorkOf(t.ctx.workEntries(G1)[0]!, row.at + CTX_BRIDGE_TIMEOUT_MS).state, "timeout", "到截止不用等推送就是超时");
  t.ctx.store.bridge({ ...row, at: Date.now() - CTX_BRIDGE_TIMEOUT_MS - 1000 });
  assert.deepEqual((await t.status(memberWho(PEER), seq)).map((d) => [d.state, d.reason]), [["failed", MENTION_REASON.timeout]]);
  await t.ctx.refreshWork(G1);
  assert.deepEqual(workOf(t), [[`ctx:${hark}`, "Hark", "timeout", MENTION_REASON.timeout]]);
  const cold = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx: cold });
  assert.deepEqual(cold.workEntries(G1), [], "刚起来时内存里还没有");
  await tick();
  assert.equal(cold.workEntries(G1).length, 1, "按表重建");
  assert.equal(await cold.bridged("gw", "m1", md("终于好了"), true), true, "超时后回调来了照常发回");
  assert.deepEqual((await t.status(memberWho(PEER), seq)).map((d) => d.state), ["replied"]);
  await cold.bridgeEnd("gw", "m1");
  assert.deepEqual(cold.workEntries(G1), []);
  await t.say(PEER, [hark], "@Hark 再来");
  assert.equal(cold.workEntries(G1).length, 1);
  cold.store.revoke(ISSUER, hark);
  cold.revoked(hark);
  await tick();
  assert.deepEqual(cold.workEntries(G1), [], "令牌结束 (吊销) 后不显示, 不用等别的事件");
});

test("桥接工作状态 (协议): ctxBridgeWork 与状态行拼法", () => {
  const now = 10_000_000;
  const f = (at: number) => ({ state: "forwarded" as const, at, done: 0, reason: "" });
  assert.equal(ctxBridgeWork([], now), null);
  assert.equal(ctxBridgeWork([f(now - 1000)], now)!.work.state, "working");
  assert.equal(ctxBridgeWork([f(now - CTX_BRIDGE_TIMEOUT_MS - 1000)], now)!.work.state, "timeout");
  assert.equal(ctxBridgeWork([f(now - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS)], now), null, "超时也只留 2 分钟");
  assert.equal(ctxBridgeWork([{ state: "failed", at: now - 9000, done: now - 1000, reason: "r" }, { state: "replied", at: now - 500, done: now - 100, reason: "" }], now), null, "后一次回复了就不再显示前一次的出错");
  assert.equal(ctxBridgeWork([{ state: "failed", at: now - 9000, done: now - 1000, reason: "r" }, f(now - 100)], now)!.work.state, "working", "有在干的以工作中为准");
  const w = (done: number) => ({ state: "watching" as const, at: now - CTX_BRIDGE_TIMEOUT_MS * 2, done, reason: "" });
  assert.deepEqual(ctxBridgeWork([w(now - 1000)], now), { work: { state: "working", turn: "replying" }, until: now - 1000 + CTX_BRIDGE_TIMEOUT_MS + CTX_WORK_SHOW_MS }, "盯梢中是回复中, 没有截止");
  assert.deepEqual([ctxBridgeWork([w(now - CTX_BRIDGE_TIMEOUT_MS - 1)], now)!.work.turn, ctxBridgeWork([w(now - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS)], now)], ["offline", null], "盯梢 31 分钟没新段也是掉线, 只留 2 分钟 (#2350)");
  assert.equal(ctxBridgeWork([w(now - 1000), f(now - 100)], now)!.work.due, now - 100 + CTX_BRIDGE_TIMEOUT_MS, "盯梢中又被 @ (插话): 截止按等回调的那次");
  const bots = [{ name: "Hark", work: { state: "working" as const, due: now + 1 } }, { name: "小明的助手" }, { name: "读报", work: { state: "failed" as const, reason: "它回复出错" } }];
  assert.deepEqual(agentWorkParts(bots, now), ["读报 出错: 它回复出错", "Hark, 小明的助手 工作中"], "没有 work 的读写模式 Agent 也写工作中");
  assert.deepEqual(agentWorkParts(bots, now + 1), [`Hark 掉线: ${MENTION_REASON.timeout}`, "读报 出错: 它回复出错", "小明的助手 工作中"], "出错与掉线排在前面");
  assert.equal(bridgeFailReason("replyFail", " 超过 30 分钟\n仍未回完 "), "它回复出错 (超过 30 分钟 仍未回完), 可以稍后再 @ 一次", "网关的错误紧跟出了什么事");
  assert.equal(bridgeFailReason("sendFail"), MENTION_REASON.sendFail, "没有错误就是原句");
});

test("桥接转发正文: 只 @ 它自己时去掉 @名字, 还 @ 了别人 (others) 时原样", () => {
  assert.equal(dropSelfMention("@产品经理 怎么样?同步一下 @小明 你看看", "产品经理", true), "@产品经理 怎么样?同步一下 @小明 你看看", "@ 了多个对象: 原封不动");
  assert.equal(dropSelfMention("@Hark 2 看下 Hark 2 的日志", "Hark 2"), "看下 Hark 2 的日志", "名字带空格按整个名字删, 正文里不带 @ 的同名文字不动");
  assert.equal(dropSelfMention("@市場調査 给我图, 市場調査的图", "市場調査"), "给我图, 市場調査的图", "日文名同样按整个名字删");
  assert.equal(dropSelfMention("先看 @Hark 再说", "Hark"), "先看 再说");
  assert.equal(dropSelfMention("@Hark2 在吗", "Hark"), "@Hark2 在吗", "名字后面不是空白不算");
  assert.equal(dropSelfMention("@a.b 看下", "a.b"), "看下", "名字里的正则字符按原样认");
});

test("桥接回发 (#674): 回合结束时一回合连续几条回复按顺序全收, 插话跳过, 到下一条用户消息为止", () => {
  const rows: [string, "user" | "assistant", string][] = [["f1", "user", "一"], ["a1", "assistant", "先看一"], ["f2", "user", "二"], ["a2", "assistant", "第一句"], ["a3", "assistant", ""], ["a4", "assistant", "第二句"], ["p1", "user", "私下"], ["a5", "assistant", "私下回"]];
  const list = rows.map(([id, role, text], i) => normalizeMessage({ id, role, text, createdAt: i + 1 }));
  const ids = (x: { id: string }[]) => x.map((m) => m.id);
  assert.deepEqual(ids(turnReplies([...list].reverse(), "f2", "f2")), ["a2", "a4"], "连续多条都收, 按时间排, 空的跳过, 私下对话不收");
  assert.deepEqual(ids(turnReplies(list, "f1", "f2")), ["a1", "a2", "a4"], "插话并成一回合: 从最早没回的转发起, 插话的用户消息跳过");
  assert.deepEqual(ids(turnReplies(list, "f1", "f2", "a2")), ["a1", "a2"], "回调给了回复 id 就收到它为止");
  assert.deepEqual(ids(turnReplies(list, "gone", "f2")), ["a2", "a4"], "最早那次不在这批消息里就从这次起");
  assert.deepEqual(turnReplies(list, "x", "y"), []);
});

// #681 方案 A: 网关回调只说明第一条回复写完; 首段发回后由闹钟接着盯网关会话, 后续回复以普通消息陆续发回
function watchKit(t: ReturnType<typeof setup>) {
  const store = new WatchStore<BridgeWatch>();
  const alarms: Record<string, number | undefined> = {};
  const pctx = { core: () => t.core, timers: { set: async (n: string, at: number) => void (alarms[n] = at), clear: async (n: string) => void delete alarms[n] } } as never;
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", text: string) => msgs.push(normalizeMessage({ id, role, text, createdAt: msgs.length + 1 }));
  const svcOf = () => ({ messages: async () => msgs });
  const fire = (s: WatchStore<BridgeWatch>, at: number) => fireBridge(svcOf, s, pctx, at);
  return { store, alarms, pctx, add, msgs, fire };
}

test("桥接盯梢: 首段引用原 @, 之后陆续写完的回复按顺序以普通消息发回 (不引用), 不重复; 重启续盯; 遇下一条用户消息停, 工作中随之结束", async () => {
  const t = setup();
  const k = watchKit(t);
  const hark = await t.grant("Hark", ["read"], TARGET);
  const seq = await t.say(PEER, [hark], "@Hark 查一下");
  k.add("m1", "user", "转发"); k.add("r1", "assistant", "先看日志");
  const t0 = Date.now();
  await t.ctx.bridged("gw", "m1", md("先看日志"), true);
  await watchBridge(k.store, k.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", cur: "r1", seen: t0 }, t0);
  assert.equal(k.store.list()[0]!.poll, t0 + BRIDGE_POLL_MS, "第一次 60 秒后取回复");
  assert.equal(k.alarms[TIMER_BRIDGE], t0 + BRIDGE_POLL_MS, "闹钟只按取回复的节奏, 不另看动态");
  // 回合落定时另发的回执 (#1209) 不算回合卡, 单独断言
  const all = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${hark}`);
  const mine = () => all().filter((e) => !isReceipt(e));
  assert.equal(mine()[0]!.reply?.seq, seq, "首段引用原 @");
  assert.deepEqual((await t.status(memberWho(PEER), seq)).map((d) => d.state), ["replied"], "首段发回即已回复");
  k.add("r2", "assistant", "找到了, 是配置"); k.add("r3", "assistant", "已改好");
  await k.fire(k.store, t0 + BRIDGE_POLL_MS);
  assert.deepEqual(mine().map(eventText), ["先看日志\n\n找到了, 是配置\n\n已改好"], "后续按顺序接在首段那条上, 群里一回合一条");
  assert.equal(mine()[0]!.reply?.seq, seq, "接上后仍引用原 @");
  assert.equal(k.store.list()[0]!.poll, t0 + 2 * BRIDGE_POLL_MS, "固定 60 秒一次");
  await k.fire(k.store, t0 + 2 * BRIDGE_POLL_MS);
  assert.equal(eventText(mine()[0]!), "先看日志\n\n找到了, 是配置\n\n已改好", "没有新的就不发, 不重复");
  const cold = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx: cold });
  const again = new WatchStore<BridgeWatch>(() => bridgeSeed(cold.store.openTurns(), () => ({ uid: ISSUER, agentId: "a1" }), t0 + 200_000));
  k.add("r4", "assistant", "补一句");
  await k.fire(again, t0 + 200_000);
  assert.deepEqual(mine().map(eventText), ["先看日志\n\n找到了, 是配置\n\n已改好\n\n补一句"], "重启后按游标续盯, 不重发");
  await cold.refreshWork(G1);
  assert.deepEqual(workOf(t).map((x) => x[2]), ["working"], "盯梢中一直工作中");
  k.add("u2", "user", "私下又问一句"); k.add("r5", "assistant", "下一回合的");
  await k.fire(again, t0 + 400_000);
  assert.ok(!eventText(mine()[0]!).includes("下一回合的") && mine().length === 1, "下一条用户消息之后的不收");
  assert.equal(again.list().length, 0, "停了");
  assert.equal(k.alarms[TIMER_BRIDGE], undefined, "没有在盯的就清掉闹钟");
  assert.deepEqual(cold.workEntries(G1), [], "停了状态行不再有它");
  assert.deepEqual(all().filter(isReceipt), [], "停了即落定; 人起的回合不回执 (#1784)");
  assert.deepEqual((await t.status(memberWho(PEER), seq)).map((d) => d.state), ["replied"]);
});

test("桥接盯梢: 30 分钟没新回复停; 游标对不上停; 回合已不在盯梢 (令牌结束) 不发", async () => {
  const t = setup();
  const k = watchKit(t);
  const hark = await t.grant("Hark", ["read"], TARGET);
  await t.say(PEER, [hark], "@Hark 查一下");
  k.add("m1", "user", "转发"); k.add("r1", "assistant", "先看");
  const t0 = Date.now();
  await t.ctx.bridged("gw", "m1", md("先看"), true);
  await watchBridge(k.store, k.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", cur: "r1", seen: t0 }, t0);
  await k.fire(k.store, t0 + CTX_BRIDGE_QUIET_MS - 1);
  assert.equal(k.store.list().length, 1, "不到 30 分钟接着盯");
  await k.fire(k.store, t0 + CTX_BRIDGE_QUIET_MS + 60_000);
  assert.equal(k.store.list().length, 0, "30 分钟没新回复停");
  assert.deepEqual(workOf(t), []);
  await t.say(PEER, [hark], "@Hark 再查");
  await t.ctx.bridged("gw", "m2", md("好"), true);
  await watchBridge(k.store, k.pctx, { uid: ISSUER, gateway: "gw", mid: "m2", agentId: "a1", cur: "gone", seen: t0 }, t0);
  await k.fire(k.store, t0 + BRIDGE_POLL_MS);
  assert.equal(k.store.list().length, 0, "游标不在会话里: 停, 不猜");
  const n = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).length;
  await t.say(PEER, [hark], "@Hark 三");
  await t.ctx.bridged("gw", "m3", md("好"), true);
  t.ctx.store.revoke(ISSUER, hark);
  await watchBridge(k.store, k.pctx, { uid: ISSUER, gateway: "gw", mid: "m3", agentId: "a1", cur: "r1", seen: t0 }, t0);
  t.ctx.store.revoke(ISSUER, hark);
  assert.equal(await t.ctx.bridgeMore("gw", "m3", { op: "append", parts: md("x") }), false, "令牌结束不再代发");
  await k.fire(k.store, t0 + BRIDGE_POLL_MS);
  assert.equal(k.store.list().length, 0, "令牌结束: 没有新回复也停");
  assert.equal(await t.ctx.bridged("gw", "m3", md("迟到的"), true), false, "令牌吊销后迟到的回调不接");
  assert.equal(t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).length, n + 2, "只有那条 @ 与首段");
  assert.deepEqual(repliesAfter([normalizeMessage({ id: "a", role: "assistant", text: "x", createdAt: 1 }), normalizeMessage({ id: "b", role: "assistant", text: "", jobStatus: "running", createdAt: 2 }), normalizeMessage({ id: "c", role: "assistant", text: "y", createdAt: 3 })], "a"), { replies: [], user: false, lost: false }, "停在还在生成的那条前, 下次再取");
});

test("桥接盯梢: 两个回合各盯各的, 新回合先停不会连带结束更早还在盯的回合", async () => {
  const t = setup();
  const k = watchKit(t);
  const hark = await t.grant("Hark", ["read"], TARGET);
  await t.say(PEER, [hark], "@Hark 一");
  k.add("m1", "user", "一"); k.add("r1", "assistant", "一的首段");
  const t0 = Date.now();
  await t.ctx.bridged("gw", "m1", md("一的首段"), true);
  await watchBridge(k.store, k.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", cur: "r1", seen: t0 }, t0);
  await t.say(PEER, [hark], "@Hark 二");
  await t.ctx.bridged("gw", "m2", md("二的首段"), true);
  await t.ctx.bridgeEnd("gw", "m2");
  assert.equal(t.ctx.bridgeLive("gw", "m1"), true, "第二回合停了, 第一回合仍在盯");
  assert.equal(t.ctx.store.bridgeByMid("gw", "m2")!.state, "replied");
  k.add("r1b", "assistant", "一的后续");
  await k.fire(k.store, t0 + BRIDGE_POLL_MS);
  const own = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${hark}`);
  const mine = own.filter((e) => !isReceipt(e)).map(eventText);
  assert.deepEqual(mine, ["一的首段\n\n@Hark 二\n\n二的首段\n\n一的后续"], "#827: 一还在跑时再 @ 并进同一张卡, 后续按顺序接上, 不漏");
  assert.deepEqual(own.filter(isReceipt), [], "人起的回合不回执 (#1784)");
});

test("桥接带图 (#691): 引用图片再 @, 图片随 media 转给网关; 读不到, 超限与非图片不转, 正文留占位", async () => {
  const t = setup();
  const { put } = fakeFiles(t);
  const hark = await t.grant("Hark", ["read"], TARGET);
  const pic = await t.say(PEER, [], "[文件] a.png", { file: put("a.png", "image/png", 3) });
  await t.say(PEER, [hark], "@Hark 这张图什么意思", { reply: pic });
  assert.deepEqual(t.sent[0]!.media, [{ name: "a.png", mimeType: "image/png", data: btoa("AAA") }], "引用的图片带上, base64");
  assert.match(t.sent[0]!.text, /说: 这张图什么意思$/, "成功时正文不加占位");
  const pdf = await t.say(PEER, [], "[文件] r.pdf", { file: put("r.pdf", "application/pdf", 3) });
  await t.say(PEER, [hark], "@Hark 看下", { reply: pdf, file: put("gone.png", "image/png", 3, false) });
  assert.equal(t.sent[1]!.media, undefined, "没有能转的图就不带 media");
  assert.match(t.sent[1]!.text, /说: 看下\n\[图片\] gone\.png\n\[文件\] r\.pdf$/, "读不到的图与非图片各留一行占位");
  await t.say(PEER, [hark], "@Hark 大图", { file: put("big.png", "image/png", 10 * 1024 * 1024 + 1, false) });
  assert.match(t.sent[2]!.text, /说: 大图\n\[图片\] big\.png$/, "超过 10MB 不读, 留占位");
});

test("带图上限 (#691): 最多 9 张, 多的留占位", async () => {
  const t = setup();
  const { files, put } = fakeFiles(t);
  const refs = Array.from({ length: 10 }, (_, i) => put(`p${i}.jpg`, "image/jpeg", 2));
  const r = await mediaOf(files, refs);
  assert.equal(r.media.length, 9);
  assert.deepEqual(r.marks, ["[图片] p9.jpg"]);
});

test("桥接转发 @ 文本: 只 @ 它自己删掉 @名字; 还 @ 了别人原样; 名字带空格按实体删; 非桥接的照原文", async () => {
  const t = setup();
  const hark = await t.grant("Hark 2", ["read"], TARGET);
  const pm = await t.grant("产品经理", ["read"], { ...TARGET, projectId: "p2" });
  const plain = await t.grant("读报", ["read"]);
  const body = (i: number) => t.sent[i]!.text.replace(/^.*?说: /, "");
  await t.say(PEER, [hark], "@Hark 2 看下 Hark 2 的日志");
  assert.equal(body(0), "看下 Hark 2 的日志", "只 @ 它: 删掉它的 @, 正文里的同名文字不动");
  await t.say(PEER, [hark, pm], "@Hark 2 @产品经理 一起看");
  assert.deepEqual([body(1), body(2)].map((b) => b.split("\n")[0]), ["@Hark 2 @产品经理 一起看", "@Hark 2 @产品经理 一起看"], "@ 了多个对象: 各自收到原文"), assert.match(body(2), /\n\(Hark 2 此刻: /, "#2350 点到的别的 Agent 有回合时另起一行状态事实");
  const seq = await t.say(PEER, [plain], "@读报 早");
  assert.equal(t.sent.length, 3, "非桥接 (没接网关) 的不经转发");
  assert.equal(eventText(t.store.bySeq(seq)!), "@读报 早", "它读到的仍是原文");
});

test("桥接回复是信息流 (#705): 代码块里的 FeedData 拆成一条 data.feed 消息, 说明文字仍是引用原 @ 的回复; 普通文字不动", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const seq = await t.say(PEER, [hark], "@Hark 查下内存价格");
  const feed = { source: "到货提醒", items: [{ title: "DDR5 32G 跌到 ¥899", url: "https://example.com/ddr5", verdict: { text: "现在买", tone: "success" } }] };
  assert.equal(await t.ctx.bridged("gw", "m1", md(`查到一条:\n\n\`\`\`json\n${JSON.stringify({ feed })}\n\`\`\``), true), true);
  const after = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.seq > seq);
  assert.equal(after.length, 2, "一条说明, 一条信息流");
  const [text, card] = after.sort((a, b) => a.seq - b.seq) as { seq: number; reply?: { seq: number }; source?: { id: string }; data?: { feed?: unknown; text?: string } }[];
  assert.equal(eventText(text as never), "查到一条:");
  assert.equal(text!.reply?.seq, seq, "说明引用原 @");
  assert.deepEqual(card!.data?.feed, parseFeed(feed), "信息流按协议规整后落进 data.feed");
  assert.equal(card!.source?.id, `ctx:${hark}`, "以它的身份");
  assert.match(eventText(card as never), /新到 1 条/, "普通群看到摘要, 不是一大段 JSON");
  // 先让第一回合落定, 否则第二次 @ 会按 #827 并进还在跑的第一回合卡, 不另起一回合
  await t.ctx.bridgeEnd("gw", "m1");
  const seq2 = await t.say(PEER, [hark], "@Hark 再看看");
  assert.equal(await t.ctx.bridged("gw", "m2", md("```json\n{\"a\": 1}\n```"), true), true);
  const last = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).find((e) => e.seq > seq2)!;
  assert.equal((last as { data?: { feed?: unknown } }).data?.feed, undefined, "不是信息流的代码块照文字发");
});

test("回复按信息流展示 (#710): 这个 Agent 关掉后信息流 JSON 按原文留在回复里, 不拆卡; 再打开照旧拆", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  t.ctx.store.update({ ...t.ctx.store.grant(hark)!, feed: false });
  const seq = await t.say(PEER, [hark], "@Hark 查下内存价格");
  const raw = `查到一条:\n\n\`\`\`json\n${JSON.stringify({ feed: { items: [{ title: "DDR5 32G 跌到 ¥899" }] } })}\n\`\`\``;
  assert.equal(await t.ctx.bridged("gw", "m1", md(raw), true), true);
  const after = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.seq > seq);
  assert.equal(after.length, 1, "只有回复本身");
  assert.equal((after[0] as { data?: { feed?: unknown } }).data?.feed, undefined, "没拆出信息流");
  assert.match(JSON.stringify(after[0]), /DDR5 32G/, "JSON 原文还在回复里");
  t.ctx.store.update({ ...t.ctx.store.grant(hark)!, feed: undefined });
  const seq2 = await t.say(PEER, [hark], "@Hark 再查");
  assert.equal(await t.ctx.bridged("gw", "m2", md(raw), true), true);
  const again = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.seq > seq2);
  assert.ok(again.some((e) => (e as { data?: { feed?: unknown } }).data?.feed), "打开后照旧拆卡");
});

// #712: 上游此刻在做什么, 回调前就开张回合卡; 每段与卡头带时间; 执行记录按 "接入人或能 @ 它" 给
test("上游动态 (#712, #729): 回调前不轮询只在时限醒; 回调后取回复时从还在生成的消息推动态写到回合卡, 不另 GET 动态; 落定后不再写; 时间盖在每段上", async () => {
  const t = setup();
  const store = new WatchStore<BridgeWatch>();
  const alarms: Record<string, number | undefined> = {};
  const pctx = { core: () => t.core, timers: { set: async (n: string, at: number) => void (alarms[n] = at), clear: async (n: string) => void delete alarms[n] } } as never;
  const msgs: CloudMessage[] = [];
  let calls = 0;
  const svcOf = () => ({ messages: async () => (calls++, msgs) }) as never;
  const hark = await t.grant("Hark", ["read"], TARGET);
  const seq = await t.say(PEER, [hark], "@Hark 查一下");
  const mine = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${hark}`);
  const card = () => mine()[0]!.data.card as MsgCard;
  const t0 = Date.now();
  await preWatchBridge(store, pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, t0);
  assert.equal(alarms[TIMER_BRIDGE], t0 + CTX_BRIDGE_START_MS, "回调前不轮询, 先在开工确认截止醒一次 (#1266)");
  assert.equal(await preHeard(store, pctx, "gw", "m1", { acked: false }), true);
  assert.ok(alarms[TIMER_BRIDGE]! > t0 + CTX_BRIDGE_TIMEOUT_MS - BRIDGE_POLL_MS && alarms[TIMER_BRIDGE]! < t0 + CTX_BRIDGE_TIMEOUT_MS, "听到开工后只在客户端翻超时前醒一次问网关 (p9)");
  msgs.push(normalizeMessage({ id: "m1", role: "user", text: "转发", createdAt: 1 }), normalizeMessage({ id: "r1", role: "assistant", text: "先看日志", createdAt: 2 }));
  await t.ctx.bridged("gw", "m1", md("先看日志"), true);
  await watchBridge(store, pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1", cur: "r1", seen: t0 }, t0);
  assert.equal(alarms[TIMER_BRIDGE], t0 + BRIDGE_POLL_MS, "回调后 60 秒取一次");
  assert.equal(calls, 0, "回调前与登记时不取");
  msgs.push(normalizeMessage({ id: "r2", role: "assistant", text: "", toolCalls: [{ name: "web_search", status: "running" }], createdAt: 3 }));
  await fireBridge(svcOf, store, pctx, t0 + BRIDGE_POLL_MS);
  assert.equal(calls, 1, "一次只取一页会话");
  assert.equal(mine().length, 1, "一回合一张卡");
  assert.match(card().face?.live ?? "", /web_search/);
  assert.equal(card().face?.src, seq, "卡上带发起这回合的 @, 两端按它取执行记录");
  assert.match(t.ctx.workEntries(G1).map((e) => e.work?.live).join(), /web_search/, "工作状态带它在做什么");
  const c = card();
  assert.equal(c.parts[0]?.type === "markdown" && c.parts[0].text, "先看日志");
  assert.ok(c.parts[0]!.at && c.face?.upd && c.face.upd >= c.parts[0]!.at, "每段有出现时间, 卡头有更新时间");
  await t.ctx.bridgeEnd("gw", "m1");
  assert.equal(card().state, "done");
  assert.equal(card().face?.live, undefined, "落定后不写动态");
  assert.equal(await t.ctx.bridgeDoing("gw", "m1", "又在想"), false, "回合落定后不再写");
});

test("执行记录 (#712): 能 @ 它的群成员与接入人可看, 别人 403; 没有管会话的插件时说没有记录; 网关会话按时间排, 这一回合标 mine", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const seq = await t.say(PEER, [hark], "@Hark 查一下");
  const get = (who: string) => call(t.core, CTX_GRANT_ROUTES, memberWho(who), "GET", `/api/v1/chats/${G1}/turns/${seq}/record`);
  const ok = await get(PEER);
  assert.equal(ok.status, 200);
  assert.equal((ok.body as TurnRecord).note, TURN_RECORD_NONE);
  assert.equal((ok.body as TurnRecord).agent, "Hark");
  t.ctx.store.update({ ...t.ctx.store.grant(hark)!, mention: { mode: "self" } });
  await assert.rejects(get(PEER), (e: { status?: number }) => e.status === 403, "不能 @ 它的看不了");
  assert.equal((await get(ISSUER)).status, 200, "接入人总能看");
  const list = [
    normalizeMessage({ id: "p0", role: "user", text: "接入人私下说的", createdAt: 1 }),
    normalizeMessage({ id: "a0", role: "assistant", text: "好", createdAt: 2 }),
    normalizeMessage({ id: "m1", role: "user", text: "转发", createdAt: 3 }),
    normalizeMessage({ id: "a1", role: "assistant", text: "", toolCalls: [{ name: "web_search", status: "running" }], createdAt: 4 }),
    normalizeMessage({ id: "u2", role: "user", text: "下一回合", createdAt: 5 }),
  ];
  assert.deepEqual(recordItems(list, "hark_m1").map((i) => [i.id, !!i.mine, i.live ?? ""]), [["p0", false, ""], ["a0", false, ""], ["m1", true, ""], ["a1", true, "正在执行 web_search"], ["u2", false, ""]]);
  assert.equal(liveOf(list, "m1"), "正在执行 web_search", "游标之后还在跑的工具");
  assert.equal(liveOf(list, "a1"), "", "到下一条用户消息为止");
});

test("逐条回调 (#756): 网关回调带 final 时定时只兜底 (不在跑时 2 分钟看一次, 在跑时 5 分钟); 每条回调叫醒盯梢立即取并接上卡; final 回调取完就停", async () => {
  const t = setup();
  const k = watchKit(t);
  const hark = await t.grant("Hark", ["read"], TARGET);
  await t.say(PEER, [hark], "@Hark 查一下");
  k.add("m1", "user", "转发"); k.add("r1", "assistant", "先看日志");
  const t0 = Date.now();
  await t.ctx.bridged("gw", "m1", md("先看日志"), true);
  await watchBridge(k.store, k.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", cur: "r1", seen: t0, push: true }, t0);
  assert.equal(k.store.list()[0]!.poll, t0 + CTX_BRIDGE_IDLE_MS, "逐条回调的网关: 2 分钟看一次上游还在不在跑 (final 丢了也能落定)");
  const mine = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${hark}`);
  k.add("r2", "assistant", "找到了");
  assert.equal(await nudgeBridge(k.store, k.pctx, "gw", "m1", false, t0 + 5_000), true);
  assert.equal(k.alarms[TIMER_BRIDGE], t0 + 5_000, "回调到了闹钟立即响");
  await k.fire(k.store, t0 + 5_000);
  assert.equal(eventText(mine()[0]!), "先看日志\n\n找到了", "回调一到就接上卡, 不等 60 秒");
  assert.equal(k.store.list()[0]!.poll, t0 + 5_000 + CTX_BRIDGE_IDLE_MS, "上游不在跑: 最后一条回复后 2 分钟再看");
  k.add("r3", "assistant", "已改好");
  await nudgeBridge(k.store, k.pctx, "gw", "m1", true, t0 + 9_000);
  await k.fire(k.store, t0 + 9_000);
  assert.equal(eventText(mine()[0]!), "先看日志\n\n找到了\n\n已改好");
  assert.equal(k.store.list().length, 0, "final: 取完就停, 不再盯 30 分钟");
  assert.equal(k.alarms[TIMER_BRIDGE], undefined);
  assert.equal(await nudgeBridge(k.store, k.pctx, "gw", "m1", false, t0 + 10_000), false, "已停的回合不再叫醒");
});

test("逐条回调 (#776): 上游还在跑时隔 40 分钟才来的回复照样接上卡, 不因 30 分钟静默停盯", async () => {
  const t = setup();
  const k = watchKit(t);
  const hark = await t.grant("Hark", ["read"], TARGET);
  await t.say(PEER, [hark], "@Hark 做个大活");
  k.add("m1", "user", "转发"); k.add("r1", "assistant", "收到, 开始做");
  const running = (id: string, at: number) => normalizeMessage({ id, role: "assistant", text: "", toolCalls: [{ name: "build", status: "running" }], createdAt: at });
  k.msgs.push(running("r2", 3));
  const t0 = Date.now();
  await t.ctx.bridged("gw", "m1", md("收到, 开始做"), true);
  await watchBridge(k.store, k.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", cur: "r1", seen: t0, push: true }, t0);
  const mine = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${hark}`);
  for (let i = 1; i <= 8; i++) await k.fire(k.store, t0 + i * BRIDGE_PUSH_POLL_MS);
  assert.equal(k.store.list().length, 1, "40 分钟没新回复, 上游还会回调: 接着盯");
  const late = t0 + 41 * 60_000;
  k.msgs[2] = normalizeMessage({ id: "r2", role: "assistant", text: "做完了", createdAt: 3 });
  k.msgs.push(running("r3", 4));
  assert.equal(await nudgeBridge(k.store, k.pctx, "gw", "m1", false, late), true);
  await k.fire(k.store, late);
  assert.equal(eventText(mine()[0]!), "收到, 开始做\n\n做完了", "迟到的回复接上卡");
  await k.fire(k.store, t0 + CTX_BRIDGE_PUSH_QUIET_MS + 60 * 60_000);
  assert.equal(k.store.list().length, 0, "6 小时没新回复才停");
});
