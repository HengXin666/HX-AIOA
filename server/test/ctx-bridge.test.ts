import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS, MENTION_REASON, agentWorkParts, bridgeFailReason, ctxBridgeWork, ctxMention, ctxWorkOf, type CtxChatBots, type CtxGrantTarget, type CtxPerm, type EventInput, type MentionDeliveries, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import type { Principal } from "../src/core";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { turnReplies, normalizeMessage } from "../src/cloud-agent/render";
import { CtxService, dropSelfMention } from "../src/ctx/service";
import { groupOf } from "../src/store";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #672: 经网关接入的 Agent 是桥接: 群里 @ 以接入人身份经网关转给它, 回复以它身份发回群
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const tick = () => new Promise((r) => setTimeout(r, 20));

function setup(fail = false) {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const sent: { uid: string; gateway: string; projectId?: string; text: string }[] = [];
  let n = 0;
  const gateway = {
    plugin: "test",
    run: async (x: { uid: string; gateway: string; projectId?: string; text: string }) => {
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
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  const say = async (from: string, ids: string[], text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) });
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
  assert.equal(await t.ctx.bridged("gw", "m1", "看了, 是空指针", true), true);
  const msgs = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50);
  assert.equal(msgs.length, before + 1, "群里多一条回复");
  const reply = msgs.find((e) => e.seq > seq)!;
  assert.equal(groupOf(reply), G1);
  assert.equal(reply.source?.id, `ctx:${hark}`, "以它的身份");
  assert.equal(reply.reply?.seq, seq, "引用原 @");
  assert.deepEqual((await t.status(memberWho(PEER), seq)).map((d) => d.state), ["replied"]);
  assert.equal(await t.ctx.bridged("gw", "m_other", "x", true), false, "对不上的不接 (照归档)");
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
  await t.ctx.bridged("gw", "m2", "一起回了", true);
  assert.deepEqual((await t.status(memberWho(ISSUER), a)).map((d) => d.state)[0], "replied", "更早还没回的一起标");
  assert.deepEqual((await t.status(memberWho(ISSUER), b)).map((d) => d.state), ["replied"]);
  const c = await t.say(ISSUER, [h], "@Hark 三");
  await t.ctx.bridged("gw", "m3", "boom", false);
  assert.deepEqual((await t.status(memberWho(ISSUER), c)).map((d) => [d.state, d.reason]), [["failed", bridgeFailReason("replyFail", "boom")]], "失败带网关给的原因 (#681)");
});

// #681: 桥接 Agent 自己不报状态, 服务端按转发与回调替它维护状态行
const workOf = (t: ReturnType<typeof setup>, now = Date.now()) => t.ctx.workEntries(G1).map((e) => [e.id, e.name, ctxWorkOf(e, now).state, ctxWorkOf(e, now).reason ?? ""]);

test("桥接工作状态: 转发后工作中 (带名字), 回合中不回调仍工作中, 回合结束回调 done 后消失并发回回复", async () => {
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
  await t.ctx.bridged("gw", "m1", "看了, 是空指针", true);
  assert.deepEqual(workOf(t), [], "回合结束回调后状态行不再有它");
  assert.equal(t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).length, n + 1, "同一时机发回合并后的回复");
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
  await t.ctx.bridged("gw", "m2", "超过 30 分钟仍未回完", false);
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
  assert.equal(await cold.bridged("gw", "m1", "终于好了", true), true, "超时后回调来了照常发回");
  assert.deepEqual((await t.status(memberWho(PEER), seq)).map((d) => d.state), ["replied"]);
  assert.deepEqual(cold.workEntries(G1), []);
  await t.say(PEER, [hark], "@Hark 再来");
  assert.equal(cold.workEntries(G1).length, 1);
  t.ctx.store.revoke(ISSUER, hark);
  await cold.refreshWork(G1);
  assert.deepEqual(cold.workEntries(G1), [], "令牌结束后不显示");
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
  const bots = [{ name: "Hark", work: { state: "working" as const, due: now + 1 } }, { name: "小明的助手" }, { name: "读报", work: { state: "failed" as const, reason: "它回复出错" } }];
  assert.deepEqual(agentWorkParts(bots, now), ["读报 出错: 它回复出错", "Hark, 小明的助手 工作中"], "没有 work 的读写模式 Agent 也写工作中");
  assert.deepEqual(agentWorkParts(bots, now + 1), [`Hark 超时: ${MENTION_REASON.timeout}`, "读报 出错: 它回复出错", "小明的助手 工作中"], "出错与超时排在前面");
  assert.equal(bridgeFailReason("replyFail", " 超过 30 分钟\n仍未回完 "), "它回复出错 (超过 30 分钟 仍未回完), 可以稍后再 @ 一次", "网关的错误紧跟出了什么事");
  assert.equal(bridgeFailReason("sendFail"), MENTION_REASON.sendFail, "没有错误就是原句");
});

test("桥接转发正文 (#674): 只去 @ 它自己, 别人的 @ 留着", () => {
  assert.equal(dropSelfMention("@产品经理 怎么样?同步一下 @小明 你看看", "产品经理"), "怎么样?同步一下 @小明 你看看");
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
