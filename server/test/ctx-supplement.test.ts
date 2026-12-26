import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type CtxGrantTarget, type CtxPerm, type EventInput, type Project, type CloudAgentSendMedia, type FileRef } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import type { Principal } from "../src/core";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { mergeTurn, supplementMention } from "../src/ctx/grant-points";
import { OWNER_UID, call, chatCore } from "./chat-core";
import type { MentionDeliveries } from "@hx-aioa/protocol";

// #778: 引用一条 @ 外接 Agent 的消息 (或它的回复) 算补充, 没再 @ 它也转给它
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
    if (target) ctx.store.update({ ...g, target });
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

test("补充 (#778): 引用 @ 它的消息转给它, 正文标补充并带引用; 引用里又 @ 了它只转一次", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const first = await t.say(PEER, [hark], "@Hark 帮我看看这个 bug");
  assert.equal(t.sent.length, 1);
  await t.say(ISSUER, [], "另外安卓也有", { reply: first });
  assert.equal(t.sent.length, 2, "引用 @ 它的那条, 没 @ 也转");
  assert.match(t.sent[1]!.text, /补充 \(引用: .*帮我看看这个 bug\): 另外安卓也有/);
  await t.say(ISSUER, [hark], "@Hark 再补一句", { reply: first });
  assert.equal(t.sent.length, 3, "又 @ 了它: 照普通 @ 转一次, 不重复");
  assert.doesNotMatch(t.sent[2]!.text, /补充/);
});

test("补充 (#778): 引用无关的消息不转; 引用它的回复也算; 切点核心按 hop 与 mentioned/own 判", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const plain = await t.say(PEER, [], "今天开会");
  await t.say(ISSUER, [], "收到", { reply: plain });
  assert.equal(t.sent.length, 0);
  const g = t.ctx.store.grant(hark)!;
  const ask = (hop: number, mentioned: boolean, own: boolean) => supplementMention(t.core, { grant: g, channel: G1, seq: 1, by: PEER, hop, ref: { seq: 1, mentioned, own } });
  assert.equal((await ask(0, false, true)).supplement, true, "引用它的回复");
  assert.equal((await ask(0, false, false)).supplement, false);
  assert.equal((await ask(1, true, false)).supplement, false, "机器人接力的不算");
});

test("同一任务一张卡 (#805): 补充的回复并进原回合卡, 时间线插一条补充, 只插一次", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const g = t.ctx.store.grant(hark)!;
  const first = await t.say(PEER, [hark], "@Hark 修一下 @ 菜单");
  await t.ctx.reply({ grant: g, channel: G1, seq: first, ok: true, step: { op: "append", parts: [{ type: "markdown", text: "收到, 开始改" }] } });
  const more = await t.say(ISSUER, [], "记得用最新主线", { reply: first });
  await t.ctx.reply({ grant: g, channel: G1, seq: more, ok: true, step: { op: "append", parts: [{ type: "markdown", text: "好, 切到最新主线" }] } });
  await t.ctx.reply({ grant: g, channel: G1, seq: more, ok: true, step: { op: "live", text: "正在跑测试" } });
  const sid = `ctx:${hark}`;
  assert.ok(!await t.core.store.byDedupe(`${sid}|bridge:${more}`), "补充不另开卡");
  const card = ((await t.core.store.byDedupe(`${sid}|bridge:${first}`))!.data as { card: { parts: { type: string; ins?: number; text?: string }[] } }).card;
  assert.deepEqual(card.parts.map((p) => p.type), ["markdown", "note", "markdown"], "补充插在两段回复之间");
  const ins = card.parts.filter((p) => p.ins === more);
  assert.equal(ins.length, 1, "同一条补充只插一次");
  assert.match(ins[0]!.text ?? "", /记得用最新主线/);
  const chained = await t.say(ISSUER, [], "还有安卓", { reply: more });
  await t.ctx.reply({ grant: g, channel: G1, seq: chained, ok: true, step: { op: "append", parts: [{ type: "markdown", text: "安卓也改" }] } });
  const again = ((await t.core.store.byDedupe(`${sid}|bridge:${first}`))!.data as { card: { parts: { ins?: number }[] } }).card;
  assert.ok(again.parts.some((p) => p.ins === chained), "引用补充的补充也并进同一张卡");
});

// #827 t1: 没引用时再 @ 它, 上一回合还在跑就并进原卡, 已落定或之间重置过接入就另开一回合
type CardEv = { data: { card: { state: string; parts: { type: string; ins?: number; text?: string }[] } } };
const cardOf = async (t: ReturnType<typeof setup>, sid: string, seq: number) => (await t.core.store.byDedupe(`${sid}|bridge:${seq}`) as unknown as CardEv | null)?.data.card;
const md = (text: string) => ({ op: "append" as const, parts: [{ type: "markdown" as const, text }] });

test("再 @ 并进在跑的回合 (#827): 上一回合进行中, 新 @ 的回复接进原卡, 时间线插这条 @", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const g = t.ctx.store.grant(hark)!;
  const sid = `ctx:${hark}`;
  const first = await t.say(PEER, [hark], "@Hark 修一下登录");
  await t.ctx.reply({ grant: g, channel: G1, seq: first, ok: true, step: md("收到, 在改") });
  const second = await t.say(ISSUER, [hark], "@Hark 顺便看下安卓");
  assert.equal(t.sent.length, 2, "新 @ 照常转给它");
  await t.ctx.reply({ grant: g, channel: G1, seq: second, ok: true, step: md("安卓也一起改") });
  assert.equal(await cardOf(t, sid, second), undefined, "不另开卡");
  const card = (await cardOf(t, sid, first))!;
  assert.deepEqual(card.parts.map((p) => p.type), ["markdown", "note", "markdown"]);
  assert.equal(card.parts.filter((p) => p.ins === second).length, 1);
  assert.equal(card.state, "going");
  const third = await t.say(PEER, [hark], "@Hark 还有 Web");
  await t.ctx.reply({ grant: g, channel: G1, seq: third, ok: true, step: { op: "live", text: "在看 Web" } });
  assert.ok((await cardOf(t, sid, first))!.parts.some((p) => p.ins === third), "并进去的回合再 @ 也接着并");
});

test("再 @ 另开回合 (#827): 上一回合已完成或出错, 新 @ 是新任务, 开新卡", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const g = t.ctx.store.grant(hark)!;
  const sid = `ctx:${hark}`;
  for (const state of ["done", "error"] as const) {
    const first = await t.say(PEER, [hark], `@Hark 任务 ${state}`);
    await t.ctx.reply({ grant: g, channel: G1, seq: first, ok: true, step: md("好") });
    await t.ctx.reply({ grant: g, channel: G1, seq: first, ok: true, step: { op: "settle", state } });
    await tick();
    const next = await t.say(ISSUER, [hark], "@Hark 新的活");
    await t.ctx.reply({ grant: g, channel: G1, seq: next, ok: true, step: md("开始新的") });
    assert.equal((await cardOf(t, sid, next))?.parts.length, 1, `上一回合 ${state}: 新开一张卡`);
    assert.ok(!(await cardOf(t, sid, first))!.parts.some((p) => p.ins === next), "原卡不插");
    // 已开了自己的卡, 后来上一回合怎样都不再改主意
    await t.ctx.reply({ grant: g, channel: G1, seq: next, ok: true, step: md("继续") });
    assert.equal((await cardOf(t, sid, next))?.parts.length, 2);
    await t.ctx.reply({ grant: g, channel: G1, seq: next, ok: true, step: { op: "settle", state: "done" } });
  }
});

test("再 @ 另开回合 (#827): 上一回合在跑但之后重置了接入 (#811), 新 @ 开新卡", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const sid = `ctx:${hark}`;
  const first = await t.say(PEER, [hark], "@Hark 旧会话的活");
  await t.ctx.reply({ grant: t.ctx.store.grant(hark)!, channel: G1, seq: first, ok: true, step: md("在做") });
  await tick();
  t.ctx.store.update({ ...t.ctx.store.grant(hark)!, delivered: Date.now() });
  await tick();
  const g = t.ctx.store.grant(hark)!;
  const next = await t.say(ISSUER, [hark], "@Hark 重置后的活");
  await t.ctx.reply({ grant: g, channel: G1, seq: next, ok: true, step: md("新会话开始") });
  assert.equal((await cardOf(t, sid, first))!.state, "going", "旧卡仍在跑");
  assert.ok(await cardOf(t, sid, next), "重置后新开一张卡");
  assert.ok(!(await cardOf(t, sid, first))!.parts.some((p) => p.ins === next));
});

test("再 @ 并不并是切点 agent.turn.merge (#827): core 只认人说的; 插件切面可改成不并", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const g = t.ctx.store.grant(hark)!;
  const ask = (hop: number, running: boolean, reset: boolean) => mergeTurn(t.core, { grant: g, channel: G1, seq: 2, by: PEER, hop, turn: 1, running, reset });
  assert.equal((await ask(0, true, false)).merge, true);
  assert.equal((await ask(1, true, false)).merge, false, "机器人接力的不并");
  assert.equal((await ask(0, false, false)).merge, false);
  assert.equal((await ask(0, true, true)).merge, false);
  const l2a = (t.core as unknown as { l2a: { aspects: (p: string) => unknown[] } }).l2a;
  const base = l2a.aspects;
  l2a.aspects = (p: string) => (p === "agent.turn.merge" ? [{ plugin: "p", run: async () => ({ merge: false }) }] : base(p));
  const sid = `ctx:${hark}`;
  const first = await t.say(PEER, [hark], "@Hark 一");
  await t.ctx.reply({ grant: g, channel: G1, seq: first, ok: true, step: md("在做") });
  const next = await t.say(PEER, [hark], "@Hark 二");
  await t.ctx.reply({ grant: g, channel: G1, seq: next, ok: true, step: md("另一件") });
  assert.ok(await cardOf(t, sid, next), "切面说不并就另开");
});

test("并进来的回合 (#827): 一次先停不把卡写完成, 回合里的几次都停了才落定; 同一回调落定的一起算", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const sid = `ctx:${hark}`;
  const first = await t.say(PEER, [hark], "@Hark 一");
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "一的首段" }], true);
  await t.say(PEER, [hark], "@Hark 二");
  await t.ctx.bridged("gw", "m2", [{ type: "markdown", text: "二的首段" }], true);
  await t.ctx.bridgeEnd("gw", "m2");
  assert.equal((await cardOf(t, sid, first))!.state, "going", "一还在盯: 卡仍进行中");
  await t.ctx.bridgeEnd("gw", "m1");
  assert.equal((await cardOf(t, sid, first))!.state, "done");
  const three = await t.say(PEER, [hark], "@Hark 三");
  await t.say(PEER, [hark], "@Hark 四");
  await t.ctx.bridged("gw", "m4", [{ type: "markdown", text: "三四一起回" }], true);
  await t.ctx.bridgeEnd("gw", "m4");
  assert.equal((await cardOf(t, sid, three))!.state, "done", "网关把三四并成一条回复: 同一回调落定, 直接定稿");
  const head = ((await t.core.store.byDedupe(`${sid}|bridge:${three}`))!.data as { card: { face: { title: string } } }).card.face.title;
  assert.equal(head, "三", "还没卡时并进来: 卡头仍是起回合那条");
});
