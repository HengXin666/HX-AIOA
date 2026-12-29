import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_SOURCE_TYPE, SETTING_TURN_GATE, ctxMention, turnEvidence, turnGateMissing, type CtxGrantTarget, type Envelope, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { eventText } from "../src/event-text";
import { OWNER_UID, chatCore } from "./chat-core";

// #2310 (research D20): Agent 派的活落定为完成时过完成门, 回复没带 工作区 + 分支 或 PR / issue 链接就把缺什么送回同一回合, 最多退 2 次; 默认关; 人起的回合不拦
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const tick = () => new Promise((r) => setTimeout(r, 20));
const ASK = /补充: 这一回合还没带交付物/;

function setup(on = true) {
  const t = chatCore([ISSUER]);
  const socks = new Map<string, WebSocket[]>();
  const host = { acceptWebSocket: (ws: WebSocket, tags: string[]) => tags.forEach((g) => socks.set(g, [...(socks.get(g) ?? []), ws])), getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  const sent: string[] = [];
  let n = 0;
  const gateway = {
    plugin: "test",
    run: async (...args: unknown[]) => {
      sent.push(JSON.stringify(args));
      return { accountId: "acc", projectId: "p1", messageId: `m${++n}` };
    },
  };
  Object.assign(t.core, { ctx, config: { settings: async () => (on ? { [SETTING_TURN_GATE]: true } : {}) }, presence: { sent() {}, polled() {}, typed() {}, touch() {} }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const issue = async (name: string, perms: ("read" | "send" | "listen")[], target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: target ? "cloud-user" : "local", name, ...(target ? { product: "hark" } : {}), scope: target ? { kind: "room", channel: G1 } : { kind: "workspace", id: WS }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  // from 给令牌 id 时以那把外接令牌发 (Agent 派的活), 否则以人发
  const say = async (ids: string[], text: string, from?: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) }, from ? { hop: 1 } : {});
    const src = from ? { source: { id: ctxMention(from), name: from, type: CTX_SOURCE_TYPE } } : { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER };
    const ev = await t.core.pipeline.fromInput(input, src as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  // 回合在第 i 次转发 (消息 id m<i>) 上答一段并落定
  const answer = async (mid: string, text: string) => {
    await ctx.bridged("gw", mid, [{ type: "markdown", text }], true);
    await ctx.bridgeEnd("gw", mid);
    await tick();
  };
  const asks = () => sent.filter((s) => ASK.test(s)).length;
  const card = (gid: string, seq: number) => t.core.store.byDedupe(`${ctxMention(gid)}|bridge:${seq}`);
  const rcpt = async (gid: string, seq: number): Promise<Envelope | null | undefined> => {
    const c = await card(gid, seq);
    return c?.data.rcpt ? c : null;
  };
  return { ...t, ctx, issue, say, answer, asks, card, rcpt, sent };
}

test("turnEvidence: 分支或 PR / issue 链接之一就算带了证据", () => {
  assert.deepEqual(turnGateMissing("收到, 已接入"), ["branch", "link"]);
  assert.equal(turnEvidence("工作区 hx-aioa, 分支 hxoa/b-10-ffedfa82-i2310").branch, true);
  assert.equal(turnEvidence("branch: feat/turn-gate").branch, true);
  assert.equal(turnEvidence("见 https://github.com/HengXin666/HX-AIOA/pull/2311").link, true);
  assert.equal(turnEvidence("https://github.com/HengXin666/HX-AIOA/issues/2310").link, true);
  assert.deepEqual(turnGateMissing("PR https://github.com/o/r/pull/1"), []);
});

test("Agent 派的活只回 \"收到, 已接入\": 不回执, 同一回合收到一条补充", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const seq = await t.say([hark], "@Hark 做 D20", pm);
  await t.answer("m1", "收到, 已接入");
  assert.equal(await t.rcpt(hark, seq), null, "没发已完成回执");
  assert.equal(t.asks(), 1, "补充送回了一次");
  assert.match(t.sent.at(-1)!, /工作区 \+ 分支/);
});

test("回复带分支和 PR 链接: 照常回执已完成, 不退回", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const seq = await t.say([hark], "@Hark 做 D20", pm);
  await t.answer("m1", "做完了, 分支 hxoa/b-10-ffedfa82-i2310\nhttps://github.com/HengXin666/HX-AIOA/pull/2312");
  assert.equal(t.asks(), 0);
  const c = await t.rcpt(hark, seq);
  assert.deepEqual(c?.data.rcpt, { seq, to: ctxMention(pm), state: "done" });
  assert.doesNotMatch(eventText(c!), /未带证据/);
});

test("人起的回合不拦; 门没开也不拦", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const seq = await t.say([hark], "@Hark 修一下");
  await t.answer("m1", "收到");
  assert.equal(t.asks(), 0, "人起的回合不退回");
  assert.equal((await t.card(hark, seq))?.data.card?.state, "done");

  const off = setup(false);
  const h2 = await off.issue("Hark", ["read"], TARGET);
  const p2 = await off.issue("PM", ["read", "send", "listen"]);
  const s2 = await off.say([h2], "@Hark 做 D20", p2);
  await off.answer("m1", "收到, 已接入");
  assert.equal(off.asks(), 0, "默认关不退回");
  assert.equal((await off.rcpt(h2, s2))?.data.rcpt?.state, "done");
});

test("连退 2 次后第 3 次放行, 回执标未带证据", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const seq = await t.say([hark], "@Hark 做 D20", pm);
  await t.answer("m1", "收到");
  await t.answer("m2", "在做了");
  assert.equal(t.asks(), 2);
  assert.equal(await t.rcpt(hark, seq), null, "退回期间不回执");
  await t.answer("m3", "还是没链接");
  assert.equal(t.asks(), 2, "第 3 次不再退回");
  const c = await t.rcpt(hark, seq);
  assert.equal(c?.data.rcpt?.state, "done");
  assert.match(eventText(c!), /未带证据: 缺 工作区 \+ 分支 或 PR \/ issue 链接 \(完成门已退回 2 次\)/);
});
