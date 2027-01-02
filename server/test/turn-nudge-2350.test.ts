import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_SOURCE_TYPE, IDLE_SOURCE, NUDGE_HELD_REASON, bridgeAdmitCore, ctxMention, nudgeCore, nudgeHasNews, nudgeHeldLine, type CtxGrantTarget, type Envelope, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { eventText } from "../src/event-text";
import { OWNER_UID, chatCore } from "./chat-core";

// #2350 P4: 桥接 Agent 在忙时别的 Agent 再 @ 催它, 服务端拦下不转发, 插进回合卡并当场回状态行; 落定后有新内容的合成一条转过去; 人 @ 与掉线照常转发; 疑似掉线 (问不清忙闲) 也拦 (#2403)
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const MINUTE_MS = 60_000;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const tick = () => new Promise((r) => setTimeout(r, 60));
type Nudge = { plugin: string; run: (x: { items: { text: string }[] }, next: () => Promise<{ keep: number[]; text: string }>) => Promise<{ keep: number[]; text: string }> };

function setup(nudge: Nudge[] = []) {
  const t = chatCore([ISSUER]);
  const host = { acceptWebSocket() {}, getWebSockets: () => [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const sent: string[] = [];
  // 网关会话列表 (#2403 按需核实); 不给时没有网关插件, 问不到
  const gw: { projects?: () => Promise<unknown[]> } = {};
  const hub = { of: () => ({ projects: () => gw.projects!() }) };
  const gateway = { plugin: "test", run: async (x: { text: string }) => (sent.push(x.text), { accountId: "acc", projectId: "p1", messageId: `m${sent.length}` }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {}, touch() {} }, l2a: { on: () => !!gw.projects, get: () => hub, aspects: (p: string) => (p === "agent.session.send" ? [gateway] : p === "agent.mention.nudge" ? nudge : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const issue = async (name: string, target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: target ? "cloud-user" : "local", name, ...(target ? { product: "hark" } : {}), scope: target ? { kind: "room", channel: G1 } : { kind: "workspace", id: WS }, perms: target ? ["read"] : ["read", "send", "listen"], mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  // from 给令牌 id 时以那把外接令牌发 (接力深度 1), 否则以人发
  const say = async (ids: string[], text: string, from?: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) }, from ? { hop: 1 } : {});
    const src = from ? { source: { id: ctxMention(from), name: "PM", type: CTX_SOURCE_TYPE } } : { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER };
    const ev = await t.core.pipeline.fromInput(input, src as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const lines = async (head: number): Promise<Envelope[]> => (await t.core.store.since(head, 100)).filter((e) => e.source?.id === IDLE_SOURCE.id);
  const card = (gid: string, seq: number) => t.core.store.byDedupe(`${ctxMention(gid)}|bridge:${seq}`);
  const age = (gid: string, seq: number, ms: number) => ctx.store.bridge({ ...ctx.store.bridgeOf(gid, seq)!, at: Date.now() - ms });
  return { ...t, ctx, issue, say, lines, card, sent, age, gw };
}

test("回复中 PM @Hark 催: Hark 对话没收到, PM 当场收到状态行, 回合卡标催促未转发, 投递状态写拦下; 落定后纯催丢弃, PM 收到回执", async () => {
  const t = setup();
  const hark = await t.issue("Hark", TARGET);
  const pm = await t.issue("PM");
  const seq = await t.say([hark], "@Hark 做探针样式", pm);
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "好的, 我现在看看" }], true);
  const head = await t.core.store.head();
  const nag = await t.say([hark], "@Hark 你快做啊!", pm);
  assert.equal(t.sent.length, 1, "催促没转进 Hark 的上游对话");
  assert.equal(t.ctx.store.bridgeOf(hark, nag), null, "不登记转发, 不占坑");
  const got = await t.lines(head);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0]!.mentions, [ctxMention(pm)]);
  assert.match(eventText(got[0]!), /^Hark 回复中, 心跳 \d+ 秒前, 没有转发; 回合落定时回执会 @ 你$/);
  const c = (await t.card(hark, seq))!;
  assert.match(eventText(c), /催促, 未转发: @Hark 你快做啊!/);
  assert.equal(c.data.card?.state, "going");
  const st = await t.ctx.status({ id: hark, channel: G1, seq: nag });
  assert.deepEqual([st.state, st.reason], ["delivered", NUDGE_HELD_REASON]);
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  assert.equal(t.sent.length, 1, "纯催丢弃, 落定后也不转");
  const done = (await t.card(hark, seq))!;
  assert.deepEqual(done.mentions, [ctxMention(pm)], "回执照常 @ PM");
  assert.match(eventText(done), /Hark 已停下/);
});

test("拦下的话里有新要求: 落定后合成一条转给 Hark (期间收到 N 条), 重复落定不重发, 新回合卡开在那条上", async () => {
  const t = setup();
  const hark = await t.issue("Hark", TARGET);
  const pm = await t.issue("PM");
  await t.say([hark], "@Hark 做探针样式", pm);
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "在做" }], true);
  await t.say([hark], "@Hark 快点", pm);
  const ask = await t.say([hark], "@Hark 另外按钮改成红色", pm);
  assert.equal(t.sent.length, 1);
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  assert.equal(t.sent.length, 2, "落定后合成转发一条");
  assert.match(t.sent[1]!, /期间收到 1 条:\n- PM: 另外按钮改成红色/);
  assert.doesNotMatch(t.sent[1]!, /快点/, "纯催不进合成的那条");
  assert.equal(t.ctx.store.bridgeOf(hark, ask)?.state, "forwarded", "挂在最后一条有新内容的上");
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  assert.equal(t.sent.length, 2, "重复落定不重发");
  await t.ctx.bridged("gw", "m2", [{ type: "markdown", text: "按钮改好了" }], true);
  assert.match(eventText((await t.card(hark, ask))!), /按钮改好了/, "新回合不并进已落定的旧卡");
});

test("人发的 @ 不拦, 照旧追加进在跑回合; Hark 闲着时 Agent @ 照常转发", async () => {
  const t = setup();
  const hark = await t.issue("Hark", TARGET);
  const pm = await t.issue("PM");
  await t.say([hark], "@Hark 一", pm);
  assert.equal(t.sent.length, 1, "闲着时 Agent @ 照常转");
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "在做" }], true);
  const head = await t.core.store.head();
  await t.say([hark], "@Hark 快做啊");
  assert.equal(t.sent.length, 2, "人催照转");
  assert.equal((await t.lines(head)).length, 0);
});

test("疑似掉线拦下合并 (#2403 问不清忙闲不重复派单), 掉线照常转发: 心跳超过 2 分钟问不到网关算疑似掉线, 31 分钟没心跳算掉线", async () => {
  const t = setup();
  const hark = await t.issue("Hark", TARGET);
  const pm = await t.issue("PM");
  const one = await t.say([hark], "@Hark 一", pm);
  t.age(hark, one, 3 * MINUTE_MS);
  const head = await t.core.store.head();
  await t.say([hark], "@Hark 快做", pm);
  assert.equal(t.sent.length, 1, "等回调 3 分钟没心跳, 网关问不到: 疑似掉线也拦下, 不重复转");
  assert.match(eventText((await t.lines(head))[0]!), /^Hark 疑似掉线, /);
  const t2 = setup();
  const h2 = await t2.issue("Hark", TARGET);
  const p2 = await t2.issue("PM");
  const s1 = await t2.say([h2], "@Hark 一", p2);
  await t2.ctx.bridged("gw", "m1", [{ type: "markdown", text: "在做" }], true);
  t2.ctx.store.bridge({ ...t2.ctx.store.bridgeOf(h2, s1)!, at: Date.now() - 40 * MINUTE_MS, done: Date.now() - 32 * MINUTE_MS });
  await t2.say([h2], "@Hark 快做", p2);
  assert.equal(t2.sent.length, 2, "31 分钟没心跳: 掉线照转");
});

test("人起的回合: 状态行不写回执会 @ 你; 切点 agent.mention.nudge 插件能改合成的那条", async () => {
  const t = setup([{ plugin: "p", run: async (x, next) => (x.items.length ? { keep: (await next()).keep, text: "插件合成" } : next()) }]);
  const hark = await t.issue("Hark", TARGET);
  const pm = await t.issue("PM");
  await t.say([hark], "@Hark 一");
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "在做" }], true);
  const head = await t.core.store.head();
  await t.say([hark], "@Hark 加一个暗色版", pm);
  assert.match(eventText((await t.lines(head))[0]!), /^Hark 回复中, 心跳 \d+ 秒前, 没有转发$/);
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  assert.equal(t.sent.length, 2);
  assert.match(t.sent[1]!, /插件合成/);
});

test("协议: 纯催判定, 状态行, admit core", () => {
  for (const s of ["@Hark 你快做啊!", "快点快点", "@A 进度如何?", "在吗", "继续", "ping"]) assert.equal(nudgeHasNews(s), false, s);
  for (const s of ["@Hark 按钮改成红色", "快点, 顺便加个测试", "用 golang 写"]) assert.equal(nudgeHasNews(s), true, s);
  assert.deepEqual(nudgeCore([{ seq: 1, from: "ctx:b", name: "B", text: "快" }]), { keep: [], text: "" });
  const v = { state: "replying" as const, beat: 0, start: 0, seg: 3 };
  assert.equal(nudgeHeldLine("A", v, 20_000, true), "A 回复中, 心跳 20 秒前, 第 3 段, 没有转发; 回合落定时回执会 @ 你");
  assert.equal(nudgeHeldLine("A", { ...v, state: "working" }, 6 * MINUTE_MS, false), "A 工作中, 心跳 6 分前, 第 3 段, 没有转发");
  const base = { channel: "r", busy: [], queue: [], slots: 3 };
  const nudge = { from: { id: "ctx:b", name: "B", receipt: false }, name: "A", now: 1 };
  assert.equal(bridgeAdmitCore({ ...base, nudge: { ...nudge, turn: { ...v, state: "queued" } } }).held !== undefined, true, "排队中也算在忙");
  assert.equal(bridgeAdmitCore({ ...base, nudge: { ...nudge, turn: { ...v, state: "stale" } } }).held !== undefined, true, "疑似掉线 (问不清) 也拦 (#2403)");
  for (const state of ["offline", "failed", "done", "blocked"] as const) assert.deepEqual(bridgeAdmitCore({ ...base, nudge: { ...nudge, turn: { ...v, state } } }), { admit: true }, state);
});

// #2403: Hark 回了过渡话后上游仍在跑, 心跳旧了按需问网关; 问到 working, 列表瞬时缺这一项, 或报错都按在忙拦下合并, 不重复派单; 网关说 idle 才照转
test("回了过渡话后 PM 再派活: 网关 working / 缺 key / 报错都拦下合并不重复转, 网关说 idle 才照转", async () => {
  const cases: [string, () => Promise<unknown[]>, number][] = [
    ["working", async () => [{ id: "p1", status: "working" }], 1],
    ["缺 key", async () => [], 1],
    ["报错", async () => Promise.reject(new Error("超时")), 1],
    ["idle", async () => [{ id: "p1", status: "idle" }], 2],
  ];
  for (const [name, projects, n] of cases) {
    const t = setup();
    t.gw.projects = projects;
    const hark = await t.issue("Hark", TARGET);
    const pm = await t.issue("PM");
    const one = await t.say([hark], "@Hark 看看工作区", pm);
    await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "好的, 我现在看看工作区 xxx" }], true);
    const row = t.ctx.store.bridgeOf(hark, one)!;
    t.ctx.store.bridge({ ...row, at: Date.now() - 4 * MINUTE_MS, done: Date.now() - 3 * MINUTE_MS });
    await t.say([hark], "@Hark 看看工作区, 顺便把测试跑了", pm);
    assert.equal(t.sent.length, n, name);
  }
});
