import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS, TURN_UNSURE_LABEL, ctxBridgeWork, ctxMention, ctxWorkLabel, ctxWorkOf, type CloudMessage, type CtxGrantTarget, type EventInput, type MentionDeliveries, type MsgCard, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { BEAT_PUSH_MS } from "../src/cloud-agent/bridge-seg";
import { TIMER_BRIDGE, fireBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook } from "../src/cloud-agent/webhook";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #2403 Web 实时: 盯梢记的心跳与问不清 (只在内存) 要进在线状态帧, 两端按推送即时变;
// 网关说还在跑却久没新回复的长任务 (过渡一句后跑测试) 不在 31 分钟后从状态条消失 (卡上误显示 已回复), 问不清时写 确认中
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
  const touched: number[] = [];
  Object.assign(t.core, { presence: { ...t.core.presence, touch: (_room: string, now = Date.now()) => void touched.push(now) } });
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
  const store = new WatchStore<BridgeWatch>();
  const alarms: Record<string, number | undefined> = {};
  const pctx = { core: () => t.core, timers: { set: async (k: string, at: number) => void (alarms[k] = at), clear: async (k: string) => void delete alarms[k] } } as never;
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", text: string, running = false) => msgs.push(normalizeMessage({ id, role, text, createdAt: msgs.length + 1, ...(running ? { toolCalls: [{ name: "web_search", status: "running" }] } : {}) }));
  const gw = { status: "" };
  const svc = { uid: ISSUER, messages: async () => msgs, projects: async () => (gw.status ? [{ id: "p1", status: gw.status }] : []) };
  const hub = { bridges: store, ctx: pctx };
  const sent = { messageId: "m1", agentId: "a1", accountId: "acc", projectId: "p1", text: "转发" };
  const hook = (body: Record<string, unknown>) => bridgeHook(svc as never, hub as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", ...body }, sent);
  // 回合卡; 落定时另发的回执 (#1209) 不算
  const mine = (id: string) => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${id}` && e.kind === "event" && !!e.data.card);
  const work = (now = Date.now()) => ctx.workEntries(G1).map((e) => ctxWorkOf(e, now));
  // 推给两端的在线状态: 留到 until 的才算还在显示 (客户端按 until 自己隐藏)
  const shown = (now: number) => ctx.workEntries(G1).filter((e) => e.until === undefined || e.until > now).map((e) => ctxWorkOf(e, now));
  return { ...t, ctx, grant, say, status, wstore: store, touched, shown, alarms, pctx, add, msgs, svc, gw, hook, mine, work, fire: (at: number) => fireBridge(() => svc as never, store, pctx, at) };
}

const MIN = 60_000;
const cardOf = (t: ReturnType<typeof setup>, id: string) => t.mine(id)[0]!.data.card as MsgCard;

test("协议: 盯梢心跳续上久没新回复的回合; 问不清只在还在跑的最新一回合标 确认中", () => {
  const now = 200_000_000;
  const row = { state: "watching" as const, at: now - 60 * MIN, done: now - 40 * MIN, reason: "" };
  const bare = ctxBridgeWork([row], now);
  assert.ok(!bare || bare.work.state !== "working", "没有心跳: 最后回复 31 分钟后不再是工作中 (改前两端就这样隐藏)");
  const w = ctxBridgeWork([row], now, { beat: now - MIN })!;
  assert.equal(w.work.state, "working", "网关说在跑的心跳续上");
  assert.equal(w.until, now - MIN + CTX_BRIDGE_TIMEOUT_MS + CTX_WORK_SHOW_MS, "留到心跳后 31 + 2 分钟");
  const u = ctxBridgeWork([row], now, { beat: now - MIN, unsure: now })!;
  assert.equal(u.work.unsure, true);
  assert.equal(ctxWorkLabel(u.work), TURN_UNSURE_LABEL);
  assert.equal(ctxWorkLabel({ state: "working", turn: "replying" }), "回复中", "没问不清照九态");
  const queued = { state: "queued" as const, at: now, done: 0, reason: "", live: "排队中 第1" };
  assert.equal(ctxBridgeWork([queued], now, { unsure: now })!.work.unsure, undefined, "排队的不标");
  const old = { state: "watching" as const, at: now - 5 * MIN, done: now - MIN, reason: "" };
  const top = { state: "replied" as const, at: now - MIN, done: now, reason: "" };
  assert.equal(ctxBridgeWork([old, top], now, { unsure: now })!.work.unsure, undefined, "问不清记在最新一回合上, 开着的是更早一回合时不标");
});

test("过渡一句后网关一直说在跑 (跑测试 40 分钟, 没新回复): 群里一直是工作中, 心跳隔 10 分钟推一帧, 不按 31 分钟消失", async () => {
  const t = setup();
  const hark = await t.grant();
  await t.say(hark, "@Hark 改完跑全量测试再回");
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "好的, 先跑测试");
  t.gw.status = "working";
  const t0 = Date.now();
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  const before = t.touched.length;
  let at = t.alarms[TIMER_BRIDGE]!;
  while (at < t0 + 45 * MIN) {
    await t.fire(at);
    assert.equal(t.wstore.list().length, 1, "网关说在跑: 不落定");
    assert.deepEqual(t.shown(at).map((w) => w.state), ["working"], `${Math.round((at - t0) / MIN)} 分钟: 两端仍显示工作中`);
    at = t.alarms[TIMER_BRIDGE]!;
  }
  // 推的帧到客户端后, 按帧里的 until 一直显示到下一帧来 (中间不靠轮询)
  assert.ok(t.shown(t0 + 45 * MIN).length === 1, "45 分钟时仍显示");
  const pushes = t.touched.length - before;
  assert.ok(pushes >= 3 && pushes <= Math.ceil((45 * MIN) / BEAT_PUSH_MS) + 1, `心跳推帧有界: ${pushes}`);
  assert.equal(cardOf(t, hark).state, "going", "回合卡不定稿");
  t.gw.status = "idle";
  await t.fire(t.alarms[TIMER_BRIDGE]!);
  assert.equal(t.wstore.list().length, 0, "网关说 idle 才落定");
  assert.equal(t.shown(Date.now() + 46 * MIN).filter((w) => w.state === "working").length, 0, "落定后不再工作中");
});

test("问不清网关忙闲: 推一帧标 确认中 (不是已结束), 问清在跑推一帧清掉; 退避重查期间不重复推", async () => {
  const t = setup();
  const hark = await t.grant();
  await t.say(hark, "@Hark 看看工作区");
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "好的, 我现在看看工作区");
  t.svc.projects = async () => {
    throw new Error("网关 /projects 超时");
  };
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  const t1 = t.alarms[TIMER_BRIDGE]!;
  const n0 = t.touched.length;
  await t.fire(t1);
  assert.equal(t.touched.length, n0 + 1, "进问不清: 推一帧");
  const e = t.ctx.workEntries(G1)[0]!;
  assert.equal(e.work?.state, "working");
  assert.equal(e.work?.unsure, true);
  assert.equal(ctxWorkLabel(ctxWorkOf(e, t1)), TURN_UNSURE_LABEL, "状态条写 确认中");
  const t2 = t.alarms[TIMER_BRIDGE]!;
  await t.fire(t2);
  assert.equal(t.touched.length, n0 + 1, "还问不清: 不重复推");
  t.svc.projects = async () => [{ id: "p1", status: "working" }];
  const t3 = t.alarms[TIMER_BRIDGE]!;
  await t.fire(t3);
  assert.equal(t.touched.length, n0 + 2, "问清在跑: 推一帧");
  assert.equal(t.ctx.workEntries(G1)[0]!.work?.unsure, undefined, "确认中 清掉, 回到九态");
  assert.equal(t.wstore.list().length, 1);
});
