import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_TIMEOUT_MS, ctxBridgeTurnOpen, ctxBridgeWork, ctxMention, ctxWorkOf, type CloudMessage, type CtxGrantTarget, type EventInput, type MentionDeliveries, type MsgCard, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { TIMER_BRIDGE, fireBridge, preWatchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook } from "../src/cloud-agent/webhook";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #790: 桥接云 Agent 久没回调但上游还在跑时不说离线; 超时或网关 interrupted 之后迟到的回复仍进群并提示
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
  const say = async (id: string, text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const status = async (seq: number) => ((await call(t.core, CTX_GRANT_ROUTES, memberWho(PEER), "GET", `/api/v1/chats/${G1}/mentions/${seq}`)).body as MentionDeliveries).items;
  const store = new WatchStore<BridgeWatch>(t.sql, "p_late");
  const alarms: Record<string, number | undefined> = {};
  const pctx = { core: () => t.core, timers: { set: async (k: string, at: number) => void (alarms[k] = at), clear: async (k: string) => void delete alarms[k] } } as never;
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", text: string, running = false) => msgs.push(normalizeMessage({ id, role, text, createdAt: msgs.length + 1, ...(running ? { toolCalls: [{ name: "web_search", status: "running" }] } : {}) }));
  const svc = { uid: ISSUER, messages: async () => msgs };
  const hub = { bridges: store, ctx: pctx };
  const sent = { message_id: "m1", agent_id: "a1", account_id: "acc", project_id: "p1", text: "转发" };
  const hook = (body: Record<string, unknown>) => bridgeHook(svc as never, hub as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", ...body }, sent);
  const mine = (id: string) => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${id}`);
  const work = (now = Date.now()) => ctx.workEntries(G1).map((e) => ctxWorkOf(e, now));
  return { ...t, ctx, grant, say, status, wstore: store, alarms, pctx, add, svc, hook, mine, work, fire: (at: number) => fireBridge(() => svc as never, store, pctx, at) };
}

test("协议: 网关说还在跑 (forwarded 的 done) 时等回调的截止从那时再算, 不翻超时", () => {
  const now = 100_000_000;
  const row = { state: "forwarded" as const, at: now - CTX_BRIDGE_TIMEOUT_MS - 60_000, done: now - 60_000, reason: "" };
  assert.equal(ctxBridgeTurnOpen(row, now), true, "还在跑就还开着");
  const w = ctxBridgeWork([row], now)!;
  assert.equal(w.work.state, "working");
  assert.equal(w.work.due, row.done + CTX_BRIDGE_TIMEOUT_MS, "截止从网关最近一次说还在跑起算");
});

test("31 分钟没回调: 截止前问一次网关会话, 还在跑就继续工作中 (不翻超时, 不说离线), 投递状态不失败; 之后迟到的回调接上卡并提示", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 跑个长任务");
  const t0 = t.ctx.store.bridgeOf(hark, seq)!.at;
  await preWatchBridge(t.wstore, t.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", accountId: "acc", projectId: "p1" }, t0);
  const wake = t.alarms[TIMER_BRIDGE]!;
  assert.ok(wake < t0 + CTX_BRIDGE_TIMEOUT_MS, "在客户端自己翻超时之前就问网关");
  t.add("m1", "user", "转发");
  t.add("r0", "assistant", "", true);
  await t.fire(wake);
  const late = t0 + CTX_BRIDGE_TIMEOUT_MS + 5 * 60_000;
  assert.deepEqual(t.work(late).map((w) => w.state), ["working"], "网关说还在跑: 过了 31 分钟仍是工作中, 右栏不会掉成离线");
  assert.match(t.work(late)[0]!.live ?? "", /web_search/, "写它在做什么");
  assert.notEqual((await t.status(seq))[0]!.state, "failed", "投递状态不报超时");
  const before = Math.max(...t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).map((e) => e.seq));
  t.add("r1", "assistant", "做完了");
  assert.equal(await t.hook({ status: "done", messageId: "r1" }), true);
  const card = t.mine(hark);
  assert.equal(card.length, 1, "回复接在同一回合的卡上");
  assert.match(JSON.stringify((card[0]!.data.card as MsgCard).parts), /做完了/);
  assert.ok(card[0]!.seq > before && card[0]!.route?.action === "push", "卡更新拿到新序号并推送, 和正常回复一样记未读与提醒");
  assert.equal((card[0]!.data.card as MsgCard).state, "going", "卡不是出错");
});

test("网关 30 分钟回调 interrupted 但会话还在跑: 不报出错, 仍是工作中; 之后同一 replyTo 的回调照常发回群", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 跑个长任务");
  t.add("m1", "user", "转发");
  t.add("r0", "assistant", "", true);
  assert.equal(await t.hook({ status: "interrupted", error: "超过 30 分钟仍未回完" }), true);
  assert.deepEqual(t.work().map((w) => w.state), ["working"], "上游还在跑, 不说出错");
  assert.notEqual((await t.status(seq))[0]!.state, "failed");
  assert.equal(t.mine(hark).every((e) => (e.data.card as MsgCard).state !== "error"), true, "回合卡不落定成出错");
  t.add("r1", "assistant", "终于做完了");
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: true }), true);
  assert.match(JSON.stringify(t.mine(hark).map((e) => e.data.card)), /终于做完了/, "迟到的回复进群");
  assert.equal((await t.status(seq))[0]!.state, "replied");
});

test("已判出错 (网关 interrupted 且当时没在跑) 后同一 replyTo 又回调成功: 重开回合发回群, 卡不再是出错", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 跑个长任务");
  t.add("m1", "user", "转发");
  assert.equal(await t.hook({ status: "interrupted", error: "超过 30 分钟仍未回完" }), true);
  assert.equal((await t.status(seq))[0]!.state, "failed", "当时没在跑: 照旧出错");
  t.add("r1", "assistant", "其实做完了");
  assert.equal(await t.hook({ status: "done", messageId: "r1" }), true);
  const cards = t.mine(hark);
  assert.match(JSON.stringify(cards.map((e) => e.data.card)), /其实做完了/, "迟到的回复不再被吞掉");
  assert.ok(cards.every((e) => (e.data.card as MsgCard).state !== "error"), "卡不再挂着出错");
  assert.equal((await t.status(seq))[0]!.state, "replied");
});
