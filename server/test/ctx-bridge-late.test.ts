import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_IDLE_MS, CTX_BRIDGE_START_MS, CTX_BRIDGE_TIMEOUT_MS, TURN_UNSURE_CAP_MS, bridgeAdmitCore, ctxBridgeTurnOpen, gatewayProbe, gatewayRunOf, turnStateOf, ctxBridgeWork, ctxMention, ctxWorkOf, type CloudMessage, type CtxGrantTarget, type EventInput, type MentionDeliveries, type MsgCard, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { BRIDGE_PUSH_POLL_MS, TIMER_BRIDGE, fireBridge, preWatchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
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

function setup(acc = "acc") {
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
  const store = new WatchStore<BridgeWatch>();
  const alarms: Record<string, number | undefined> = {};
  const pctx = { core: () => t.core, timers: { set: async (k: string, at: number) => void (alarms[k] = at), clear: async (k: string) => void delete alarms[k] } } as never;
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", text: string, running = false) => msgs.push(normalizeMessage({ id, role, text, createdAt: msgs.length + 1, ...(running ? { toolCalls: [{ name: "web_search", status: "running" }] } : {}) }));
  // 默认是报状态的网关 (Hark): status 空时列表里有别的会话带状态, 唯独缺这一会话 (瞬时缺项, unknown); Loai 那样整表不报状态的用例自己换 projects
  const gw = { status: "" };
  const svc = { uid: ISSUER, messages: async () => msgs, projects: async (): Promise<{ id: string; status?: string }[]> => (gw.status ? [{ id: "p1", status: gw.status }] : [{ id: "p0", status: "idle" }]) };
  const hub = { bridges: store, ctx: pctx };
  const sent = { messageId: "m1", agentId: "a1", accountId: acc, projectId: "p1", text: "转发" };
  const hook = (body: Record<string, unknown>) => bridgeHook(svc as never, hub as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", ...body }, sent);
  // 回合卡; 落定时另发的回执 (#1209) 不算
  const mine = (id: string) => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${id}` && e.kind === "event" && !!e.data.card);
  const work = (now = Date.now()) => ctx.workEntries(G1).map((e) => ctxWorkOf(e, now));
  return { ...t, ctx, grant, say, status, wstore: store, alarms, pctx, add, msgs, svc, gw, hook, mine, work, fire: (at: number) => fireBridge(() => svc as never, store, pctx, at) };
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
  t.add("m1", "user", "转发");
  t.add("r0", "assistant", "", true);
  // 开工确认 (#1266) 先问一次: 在跑就按开工续等
  await t.fire(t.alarms[TIMER_BRIDGE]!);
  const wake = t.alarms[TIMER_BRIDGE]!;
  assert.ok(wake < t0 + CTX_BRIDGE_START_MS + CTX_BRIDGE_TIMEOUT_MS, "在客户端自己翻超时之前就问网关");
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
  // 动态开张的卡接上第一段正文照开张落库 (#1350 主人定): 换新序号并推送, 和正常回复一样记未读与提醒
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
  const receipts = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${hark}` && !(e.kind === "event" && e.data.card));
  assert.deepEqual(receipts, [], "人起的回合不回执 (#1784); 派活 Agent 的迟到成功见 turn-receipt.test.ts");
  assert.equal((await t.status(seq))[0]!.state, "replied");
});

// 网关的 final 丢了或迟迟不到: 盯梢见上游不在跑且安静 2 分钟就落定, 不转圈 6 小时
const cardOf = (t: ReturnType<typeof setup>, id: string) => t.mine(id)[0]!.data.card as MsgCard;

test("逐条回调没等到 final: 上游已不在跑 (网关说 idle), 最后一条回复后安静 2 分钟就落定回合, 群里不再工作中", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 查一下");
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "做完了");
  t.gw.status = "idle";
  const t0 = Date.now();
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  assert.deepEqual(t.work().map((w) => w.state), ["working"], "首条回调后进盯梢");
  const wake = t.alarms[TIMER_BRIDGE]!;
  assert.ok(wake <= Date.now() + CTX_BRIDGE_IDLE_MS && wake >= t0 + CTX_BRIDGE_IDLE_MS, "2 分钟后就取一次看上游还在不在跑, 不等 5 分钟兜底");
  await t.fire(wake);
  assert.equal(t.wstore.list().length, 0, "上游不在跑且安静 2 分钟: 落定, 不等 final");
  assert.deepEqual(t.work(), [], "状态行里它消失");
  assert.equal(cardOf(t, hark).state, "done", "回合卡定稿");
  assert.equal((await t.status(seq))[0]!.state, "replied");
  assert.equal(t.alarms[TIMER_BRIDGE], undefined);
});

test("逐条回调: 上游还在跑 (有进行中的块) 时不按 2 分钟落定, 照旧等; 跑完写完最后一条后安静 2 分钟才落定", async () => {
  const t = setup();
  const hark = await t.grant();
  await t.say(hark, "@Hark 做个大活");
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "收到, 开始做");
  t.add("r2", "assistant", "", true);
  t.gw.status = "idle";
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  const t1 = t.alarms[TIMER_BRIDGE]!;
  await t.fire(t1);
  assert.equal(t.wstore.list().length, 1, "还在跑: 接着盯");
  assert.deepEqual(t.work(t1).map((w) => w.state), ["working"]);
  assert.match(t.work(t1)[0]!.live ?? "", /web_search/);
  assert.equal(t.alarms[TIMER_BRIDGE], t1 + BRIDGE_PUSH_POLL_MS, "还在跑时只按 5 分钟兜底取");
  const t2 = t1 + BRIDGE_PUSH_POLL_MS;
  await t.fire(t2);
  assert.equal(t.wstore.list().length, 1, "过了 2 分钟仍在跑也不落定");
  t.msgs[2] = normalizeMessage({ id: "r2", role: "assistant", text: "做完了", createdAt: 3 });
  const t3 = t.alarms[TIMER_BRIDGE]!;
  await t.fire(t3);
  assert.match(JSON.stringify(cardOf(t, hark).parts), /做完了/, "最后一条接上卡");
  assert.equal(t.wstore.list().length, 1, "刚写完还不落定 (留 2 分钟给紧跟着的下一条)");
  assert.equal(t.alarms[TIMER_BRIDGE], t3 + CTX_BRIDGE_IDLE_MS, "不在跑时 2 分钟后再看一次");
  await t.fire(t3 + CTX_BRIDGE_IDLE_MS);
  assert.equal(t.wstore.list().length, 0, "安静 2 分钟且不在跑: 落定");
  assert.equal(cardOf(t, hark).state, "done");
});

test("逐条回调: final 到了照旧马上落定, 不等 2 分钟", async () => {
  const t = setup();
  const hark = await t.grant();
  await t.say(hark, "@Hark 查一下");
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "先看");
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  t.add("r2", "assistant", "好了");
  const now = Date.now() + 1000;
  assert.equal(await t.hook({ status: "done", messageId: "r2", final: true }), true);
  assert.ok(t.alarms[TIMER_BRIDGE]! <= now, "final 叫醒盯梢立即取");
  await t.fire(now);
  assert.match(JSON.stringify(cardOf(t, hark).parts), /好了/);
  assert.equal(t.wstore.list().length, 0, "final: 取完就停");
  assert.equal(cardOf(t, hark).state, "done");
});

test("final 到了但取会话失败 (网关读上游出错): 1 分钟一次重取, 连续取不到就落定, 不按 5 分钟退避转圈半小时", async () => {
  const t = setup();
  const hark = await t.grant();
  await t.say(hark, "@Hark 查一下");
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "先看");
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  t.svc.messages = async () => {
    throw new Error("网关读上游失败");
  };
  let at = Date.now() + 1000;
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: true }), true);
  for (let i = 0; i < 4; i++) {
    await t.fire(at);
    assert.equal(t.wstore.list().length, 1, "还在重取");
    assert.equal(t.alarms[TIMER_BRIDGE], at + 60_000, "final 之后 1 分钟一次");
    at = t.alarms[TIMER_BRIDGE]!;
  }
  await t.fire(at);
  assert.equal(t.wstore.list().length, 0, "连续取不到: 落定");
  assert.equal(cardOf(t, hark).state, "done");
});

// #2314: 回复一条进展后 Hark 去等测试 / 跑子任务, 会话消息里没有进行中的块, 但网关 (BotArk 按 Hark 会话状态) 说还在跑: 不按 2 分钟落定, 等 final
test("逐条回调: 消息里没进行中的块但网关说会话还在跑, 不按 2 分钟提前落定成已回复; 网关说停了才落定", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 改完跑测试再回");
  const open = () => t.ctx.store.bridgeOf(hark, seq)!.state;
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "开工了, 先跑测试");
  t.gw.status = "working";
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  const t1 = t.alarms[TIMER_BRIDGE]!;
  await t.fire(t1);
  assert.equal(t.wstore.list().length, 1, "网关说还在跑: 接着盯, 不落定");
  assert.deepEqual(t.work(t1).map((w) => w.state), ["working"], "群里仍是工作中");
  assert.equal(cardOf(t, hark).state, "going", "回合卡不定稿");
  assert.equal(open(), "watching", "转发记录仍在盯梢, 没翻成 replied (不发回执)");
  const t2 = t.alarms[TIMER_BRIDGE]!;
  assert.ok(t2 > t1, "还在跑时照兜底节奏再取");
  t.gw.status = "idle";
  await t.fire(t2);
  assert.equal(t.wstore.list().length, 0, "网关说停了且安静过 2 分钟: 落定");
  assert.equal(cardOf(t, hark).state, "done");
  assert.equal(open(), "replied");
});

// #2403: Hark 回一句过渡话 ("好的, 我现在看看工作区 xxx") 后上游仍在跑, 消息里没有进行中的块; 网关忙闲问不清 (报错, 超时, 缺会话, 列表瞬时缺这一项) 不当成停了
test("协议: 网关忙闲, 问不到, 缺 scope, 报状态的网关瞬时缺这一项或没状态是 unknown; 整表不报状态或 loai_* 别名是 none", () => {
  assert.equal(gatewayRunOf(null, "p1"), "unknown");
  assert.equal(gatewayRunOf([{ id: "p1", status: "working" }], undefined), "unknown");
  assert.equal(gatewayRunOf([{ id: "p0", status: "idle" }], "p1"), "unknown", "报状态的网关 (Hark) 瞬时缺这一项");
  assert.equal(gatewayRunOf([{ id: "p1" }, { id: "p0", status: "working" }], "p1"), "unknown", "报状态的网关这一项缺 key");
  assert.equal(gatewayRunOf([{ id: "p1", status: "working" }], "p1"), "working");
  assert.equal(gatewayRunOf([{ id: "p1", status: "idle" }], "p1"), "idle");
  // Loai 网关 (#2403 回归): /projects 成功但整表没有 status, 或会话是不进列表的 loai_* 别名
  assert.equal(gatewayRunOf([{ id: "p1" }, { id: "p2" }], "p1"), "none");
  assert.equal(gatewayRunOf([], "p1"), "none");
  assert.equal(gatewayRunOf([{ id: "p0", status: "idle" }], "loai_abc"), "none", "别名不在列表不算瞬时缺项");
  assert.equal(gatewayRunOf([{ id: "loai_abc", status: "working" }], "loai_abc"), "working", "上游以后给了 status 自动走三态");
  assert.deepEqual(gatewayProbe([{ id: "p1" }], "none", 5), { at: 5, ok: true }, "探活只记问到, 不说停了也不说在跑");
  assert.deepEqual(gatewayProbe(null, "unknown", 5), { at: 5, ok: false });
});

// #2403 回归: Loai 网关 (/projects 无 status 字段, webhook complete 永远 final:false) 不能每回合卡工作中 31 分钟再按出错落定
test("Loai 无 status 网关: 过渡话后安静满 2 分钟按完成落定, 不等 31 分钟兜底, 不写出错, 别的 @ 不再被拦", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@4B-Mmai之王 看看工作区");
  const open = () => t.ctx.store.bridgeOf(hark, seq)!;
  t.svc.projects = async () => [{ id: "p1" }, { id: "p9" }];
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "好的, 我看看工作区");
  t.add("r2", "assistant", "", true);
  const t0 = Date.now();
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  const t1 = t.alarms[TIMER_BRIDGE]!;
  await t.fire(t1);
  assert.equal(t.wstore.list().length, 1, "上游还在生成 (有进行中的块): 不落定");
  assert.deepEqual(t.work(t1).map((w) => w.state), ["working"]);
  t.msgs[2] = normalizeMessage({ id: "r2", role: "assistant", text: "看完了, 工作区没问题", createdAt: 3 });
  const t2 = t.alarms[TIMER_BRIDGE]!;
  await t.fire(t2);
  assert.match(JSON.stringify(cardOf(t, hark).parts), /看完了/, "最后一条接上卡");
  assert.equal(t.wstore.list().length, 1, "刚写完还不落定 (留 2 分钟给紧跟着的下一条)");
  const t3 = t.alarms[TIMER_BRIDGE]!;
  assert.equal(t3, t2 + CTX_BRIDGE_IDLE_MS, "2 分钟后再看一次, 不按 unknown 退避");
  await t.fire(t3);
  const at = t3;
  assert.equal(t.wstore.list().length, 0, "不报状态的网关: 安静满 2 分钟就落定");
  assert.ok(at - t0 < TURN_UNSURE_CAP_MS / 2, "落定在安静窗口, 不拖到 31 分钟兜底");
  assert.equal(cardOf(t, hark).state, "done", "按完成落定, 不写出错");
  assert.doesNotMatch(JSON.stringify(cardOf(t, hark).parts), /问不清网关忙闲/);
  assert.equal(open().state, "replied");
  const v = turnStateOf(open(), {}, at);
  assert.equal(v.state, "done");
  assert.equal(bridgeAdmitCore({ channel: G1, busy: [], slots: 1, queue: [], nudge: { name: "4B-Mmai之王", turn: v, now: at, from: { receipt: false } } } as never).admit, true, "落定后别的 Agent 再 @ 不拦");
  assert.deepEqual(t.work(at), [], "群里不再工作中");
});

test("Hark 报状态的网关: 安静 2 分钟时说 working 照兜底等 final, 说 idle 才落定 (三态不变)", async () => {
  const t = setup();
  const hark = await t.grant();
  await t.say(hark, "@Hark 改完跑测试");
  t.svc.projects = async () => [{ id: "p1", status: t.gw.status }, { id: "p0", status: "idle" }];
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "开工了, 先跑测试");
  t.gw.status = "working";
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  const t1 = t.alarms[TIMER_BRIDGE]!;
  await t.fire(t1);
  assert.equal(t.wstore.list().length, 1, "working: 不落定");
  assert.equal(t.alarms[TIMER_BRIDGE], t1 + BRIDGE_PUSH_POLL_MS, "working 照 5 分钟兜底");
  t.gw.status = "idle";
  await t.fire(t.alarms[TIMER_BRIDGE]!);
  assert.equal(t.wstore.list().length, 0, "idle: 落定");
  assert.equal(cardOf(t, hark).state, "done");
});

test("过渡纯文本 + 安静 2 分钟 + /projects 报错: 不落定, 群里仍是工作中, 退避重查; 安静满兜底时限才落定", async () => {
  const t = setup();
  const hark = await t.grant();
  const seq = await t.say(hark, "@Hark 看看工作区");
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "好的, 我现在看看工作区 xxx");
  t.svc.projects = async () => {
    throw new Error("网关 /projects 超时");
  };
  const t0 = Date.now();
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  const wake = t.alarms[TIMER_BRIDGE]!;
  await t.fire(wake);
  assert.equal(t.wstore.list().length, 1, "问不清忙闲: 不落定");
  assert.equal(cardOf(t, hark).state, "going", "回合卡不定稿");
  assert.notEqual(t.ctx.store.bridgeOf(hark, seq)!.state, "replied", "不翻成已回复, 不发回执");
  assert.deepEqual(t.work(wake).map((w) => w.state), ["working"], "群里仍是工作中, 不读成已完成");
  assert.equal(t.alarms[TIMER_BRIDGE], wake + 60_000, "退避 1 分钟重查");
  let at = t.alarms[TIMER_BRIDGE]!;
  for (let i = 0; i < 30 && t.wstore.list().length; i++) {
    assert.ok(at <= t0 + TURN_UNSURE_CAP_MS + 60_000, "兜底时限一到就醒, 不往后拖");
    await t.fire(at);
    if (t.wstore.list().length) assert.ok(at - t0 < TURN_UNSURE_CAP_MS, "兜底时限前一直不落定");
    at = t.alarms[TIMER_BRIDGE] ?? at;
  }
  assert.equal(t.wstore.list().length, 0, "安静满兜底时限: 落定");
  assert.equal(cardOf(t, hark).state, "error", "问不清到兜底按中断落定, 不说已完成 (#2403)");
  assert.match(JSON.stringify(cardOf(t, hark).parts), /问不清网关忙闲/, "卡上写原因");
  assert.equal((await t.status(seq))[0]!.state, "replied", "回复已发回本群 (投递状态), 回合本身按出错落定");
});

test("网关列表瞬时缺这个会话 (状态缺 key): 不落定; 下一次问到 idle 才落定, 问到 working 照兜底等", async () => {
  const t = setup();
  const hark = await t.grant();
  await t.say(hark, "@Hark 看看");
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "好的, 我先看看");
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  const t1 = t.alarms[TIMER_BRIDGE]!;
  await t.fire(t1);
  assert.equal(t.wstore.list().length, 1, "缺 key: 不落定");
  t.gw.status = "working";
  const t2 = t.alarms[TIMER_BRIDGE]!;
  await t.fire(t2);
  assert.equal(t.wstore.list().length, 1, "working: 不落定");
  assert.equal(t.alarms[TIMER_BRIDGE], t2 + BRIDGE_PUSH_POLL_MS, "working 照 5 分钟兜底");
  t.gw.status = "idle";
  await t.fire(t.alarms[TIMER_BRIDGE]!);
  assert.equal(t.wstore.list().length, 0, "idle: 落定");
  assert.equal(cardOf(t, hark).state, "done");
});

// #2403 BotArk #111: 盯梢中上游以 interrupted + final 收尾 (游标丢失, 连续取不到), 不再当已完成
test("盯梢中回调 interrupted + final: 取完剩下的按中断落定, 卡写原因, 不是已完成", async () => {
  const t = setup();
  const hark = await t.grant();
  await t.say(hark, "@Hark 看看工作区");
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "好的, 我现在看看工作区");
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  t.add("r2", "assistant", "看到两个问题");
  assert.equal(await t.hook({ status: "interrupted", error: "后续回复游标丢失, 无法确认回合是否结束", final: true }), true);
  await t.fire(t.alarms[TIMER_BRIDGE]!);
  assert.equal(t.wstore.list().length, 0, "落定");
  const c = cardOf(t, hark);
  assert.equal(c.state, "error");
  assert.match(JSON.stringify(c.parts), /看到两个问题/, "剩下的回复照样接上");
  assert.match(JSON.stringify(c.parts), /中断了[\s\S]*游标丢失/, "卡上写中断原因");
});

test("盯梢中回调 interrupted + final 但会话里还在生成: 不落定, 接着盯, 之后正常 final 落定成已完成", async () => {
  const t = setup();
  const hark = await t.grant();
  await t.say(hark, "@Hark 看看");
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "好的");
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  t.add("r2", "assistant", "", true);
  assert.equal(await t.hook({ status: "interrupted", error: "轮询持续出错", final: true }), true);
  await t.fire(t.alarms[TIMER_BRIDGE]!);
  assert.equal(t.wstore.list().length, 1, "还在生成: 不落定");
  assert.equal(cardOf(t, hark).state, "going");
  t.msgs.pop();
  t.add("r2", "assistant", "做完了");
  assert.equal(await t.hook({ status: "done", messageId: "r2", final: true }), true);
  await t.fire(t.alarms[TIMER_BRIDGE]!);
  assert.equal(t.wstore.list().length, 0);
  assert.equal(cardOf(t, hark).state, "done");
});

// #2403 回归二: BotArk v1.13.30 Loai /projects 混合返回 (在途 working, 收齐 idle, 失败或别处发起的不带 status); 本会话没 status 不能因别的会话有 status 判 unknown 卡 31 分钟
test("Loai 混合列表: 别的会话带 status, 本会话没有, 账号平台是 Loai: 安静满 2 分钟按完成落定, /workspace 只查一次", async () => {
  const t = setup("acc-loai");
  const hark = await t.grant();
  await t.say(hark, "@4B-Mmai之王 看看工作区");
  let ws = 0;
  t.svc.projects = async () => [{ id: "p1" }, { id: "p9", status: "working" }, { id: "loai_new_x", status: "working", aliasOf: "p9" }] as never;
  Object.assign(t.svc, { workspace: async () => (ws++, { accounts: [{ id: "acc-loai", platform: "meta-mmai" }] }) });
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "好的, 我看看工作区");
  const t0 = Date.now();
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  for (let i = 0; i < 4 && t.wstore.list().length; i++) await t.fire(t.alarms[TIMER_BRIDGE]!);
  assert.equal(t.wstore.list().length, 0, "Loai 会话没 status 是不报状态, 不是瞬时缺项: 落定");
  assert.ok(Date.now() - t0 < TURN_UNSURE_CAP_MS && (t.alarms[TIMER_BRIDGE] ?? 0) - t0 < TURN_UNSURE_CAP_MS / 2, "不拖到 31 分钟兜底");
  assert.equal(cardOf(t, hark).state, "done", "按完成落定, 不写出错");
  assert.doesNotMatch(JSON.stringify(cardOf(t, hark).parts), /问不清网关忙闲/);
  assert.equal(ws, 1, "账号平台查一次就记住");
});

test("Hark 混合列表: 本会话缺 status, 账号平台是 hark: 仍是问不清, 不落定 (#2403 场景不变)", async () => {
  const t = setup("acc-hark");
  const hark = await t.grant();
  await t.say(hark, "@Hark 改完跑测试");
  t.svc.projects = async () => [{ id: "p1" }, { id: "p0", status: "idle" }];
  Object.assign(t.svc, { workspace: async () => ({ accounts: [{ id: "acc-hark", platform: "hark" }] }) });
  t.add("m1", "user", "转发");
  t.add("r1", "assistant", "开工了, 先跑测试");
  assert.equal(await t.hook({ status: "done", messageId: "r1", final: false }), true);
  await t.fire(t.alarms[TIMER_BRIDGE]!);
  await t.fire(t.alarms[TIMER_BRIDGE]!);
  assert.equal(t.wstore.list().length, 1, "报状态的网关缺 key: unknown 退避重查, 不落定");
  assert.equal(cardOf(t, hark).state, "going");
});
