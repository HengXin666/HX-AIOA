import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CTX_SOURCE_TYPE, ctxMention, ctxTurnFact, ctxTurnTag, renderCtx, renderCtxPacket, type CtxGrantTarget, type CtxMsgTurn, type EventInput } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService, packetOf } from "../src/ctx/service";
import { CtxReader } from "../src/ctx/view";
import { eventOf } from "../src/ctx/stream";
import { cardSegs } from "../src/ctx/turn-view";
import { eventText } from "../src/event-text";
import { OWNER_UID, chatCore } from "./chat-core";

// #2350 P3: 下游 Agent 读得到回合状态: ctx read 回合卡行带标签, 转发与触发包里点到的别的桥接 Agent 一行事实, 回执带段数
const FIX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/ctx-turn/tags.json", import.meta.url), "utf8")) as { now: number; name: string; cases: { name: string; turn: CtxMsgTurn; tag: string; fact: string }[] };
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const tick = () => new Promise((r) => setTimeout(r, 20));
const target = (agentId: string, projectId: string): CtxGrantTarget => ({ gateway: "gw", agentId, accountId: "acc", projectId });

function setup() {
  const t = chatCore([ISSUER]);
  const host = { acceptWebSocket: () => undefined, getWebSockets: () => [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const sent: string[] = [];
  let n = 0;
  const gateway = { plugin: "test", run: async (x: { text: string }) => (sent.push(x.text), { accountId: "acc", projectId: "p1", messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {}, touch() {} }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject({ id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
  t.projects.place(G1, "j:a", 0);
  const issue = async (name: string, perms: string[], tg?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: tg ? "cloud-user" : "local", name, ...(tg ? { product: "hark" } : {}), scope: tg ? { kind: "room", channel: G1 } : { kind: "workspace", id: WS }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    const g = ctx.store.grant(r.grant.id)!;
    if (tg) ctx.store.update({ ...g, target: tg });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  const say = async (ids: string[], text: string, from?: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) }, from ? { hop: 1 } : {});
    const src = from ? { source: { id: ctxMention(from), name: from, type: CTX_SOURCE_TYPE } } : { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER };
    const ev = await t.core.pipeline.fromInput(input, src as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const card = async (gid: string, seq: number) => (await t.core.store.byDedupe(`${ctxMention(gid)}|bridge:${seq}`))!;
  const read = async (reader: string, gid: string, seq: number) => renderCtx(await new CtxReader(t.core, ctx.store.grant(reader)!).all([await card(gid, seq)])).text;
  return { ...t, ctx, sent, issue, say, card, read };
}

test("状态标签与事实行: 协议与 CLI 同读一份样例", () => {
  for (const c of FIX.cases) {
    assert.equal(ctxTurnTag(c.turn, FIX.now), c.tag, c.name);
    assert.equal(ctxTurnFact({ name: FIX.name, turn: c.turn }, FIX.now), c.fact, c.name);
  }
});

test("ctx read: 进行中的回合卡行带 [回复中 · 心跳 · 第 n 段], 落定后 [已停下 · 时间 落定], 末句写 正在实现 也照样已停下 (#2422)", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], target("a1", "p1"));
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const seq = await t.say([hark], "@Hark 做 A", pm);
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "好的, 我现在看看" }], true);
  const going = await t.read(pm, hark, seq);
  assert.match(going, /Hark \[bot\] \[(工作中|回复中) · 心跳 \d+ 秒前 · 第 1 段\] ↩#\d+「[^」]*」: 好的/, going);
  assert.equal((await t.card(hark, seq)).data.card?.state, "going");
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "改后版 Web 和安卓两路正在实现出图" }], true);
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  const done = await t.read(pm, hark, seq);
  assert.match(done, /Hark \[bot\] \[已停下 · \d\d:\d\d 落定\] ↩#\d+「[^」]*」: [\s\S]*正在实现/, done);
});

test("转发与触发包: 同一条 @ 还点到的别的桥接 Agent 带一行此刻状态事实, 只点它自己不带", async () => {
  const t = setup();
  const a = await t.issue("A", ["read"], target("a1", "p1"));
  const b = await t.issue("B", ["read"], target("a2", "p2"));
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  await t.say([a], "@A 做 A", pm);
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "好的" }], true);
  assert.ok(!t.sent[0]!.includes("此刻"), "只点 A 时不带事实行");
  const seq = await t.say([a, b], "@A @B 你们对一下", pm);
  const toB = t.sent.at(-1)!;
  assert.match(toB, /\(A 此刻: (工作中|回复中), 心跳 \d+ 秒前, 第 1 段, 回合 \d\d:\d\d 开始\)/, toB);
  assert.ok(!/hxaioa/.test(toB.split("此刻")[1]!), "事实行不带命令");
  const ev = (await t.core.store.bySeq(seq))!;
  const packet = await packetOf(new CtxReader(t.core, t.ctx.store.grant(pm)!), ev, false);
  assert.deepEqual(packet.peers?.map((p) => p.name), ["A"], "B 在这条之前没有回合, 不列; A 列这条之前的回合");
  assert.match(renderCtxPacket(packet), /\n\(A 此刻: (工作中|回复中), 心跳 \d+ 秒前, 第 1 段, 回合 \d\d:\d\d 开始\)$/);
});

test("回执带段数: 回了 3 次, 回执写 共 3 段", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], target("a1", "p1"));
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const seq = await t.say([hark], "@Hark 做 A", pm);
  for (const s of ["第一段", "第二段", "第三段"]) {
    await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: s }], true);
    await new Promise((r) => setTimeout(r, 5));
  }
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  assert.match(eventText(await t.card(hark, seq)), /Hark 已停下 · 用时 1 分 · 共 3 段/);
});

test("段数: 卡上有段号 (srcs) 读段号, 老卡按追加次数 (#2350 g5)", () => {
  const md = (at: number) => ({ type: "markdown" as const, text: "x", at });
  assert.equal(cardSegs({ state: "going", parts: [md(1), md(1), md(2)] }), 2, "老卡: 同一时间的部件算一段");
  assert.equal(cardSegs({ state: "going", parts: [md(1)], srcs: ["m1", "m2", "m3"] }), 3, "有段号读段号");
});

test("#2403 全局流事件带回合状态: 进行中的回合卡标工作中一类 (等回复的一方据它不把过渡话当回完), 落定后标已停下 (#2422)", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], target("a1", "p1"));
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const seq = await t.say([hark], "@Hark 做 A", pm);
  const sub = { grant: t.ctx.store.grant(pm)!, rd: new CtxReader(t.core, t.ctx.store.grant(pm)!), filter: {} };
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "好的, 我现在看看" }], true);
  const going = await eventOf(t.core, sub as never, await t.card(hark, seq));
  assert.ok(going?.turnState && ["working", "replying", "delivered"].includes(going.turnState.state), JSON.stringify(going?.turnState));
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  assert.equal((await eventOf(t.core, sub as never, await t.card(hark, seq)))?.turnState?.state, "done");
  const plain = await eventOf(t.core, sub as never, (await t.core.store.bySeq(seq))!);
  assert.equal(plain?.turnState, undefined, "普通消息不带");
});
