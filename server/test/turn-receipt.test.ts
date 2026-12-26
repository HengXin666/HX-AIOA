import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_SOURCE_TYPE, ctxMention, ctxTriggered, type CtxGrantTarget, type Envelope, type EventInput, type Project, type ReceiptStats } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { eventText } from "../src/event-text";
import { receiptStatsLoad } from "../src/ctx/receipt-stats";
import { CTX_STREAM_TAG } from "../src/ctx/stream";
import { OWNER_UID, chatCore } from "./chat-core";

// #1209: 桥接回合落定时以桥接 Agent 身份 @ 回起回合的人一次; 观测读时算谁在听, 听了多少, 省了多少
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const tick = () => new Promise((r) => setTimeout(r, 20));
type Perm = "read" | "send" | "listen";

function setup(send: (n: number) => unknown = () => undefined) {
  const t = chatCore([ISSUER]);
  const socks = new Map<string, WebSocket[]>();
  const host = { acceptWebSocket: (ws: WebSocket, tags: string[]) => tags.forEach((g) => socks.set(g, [...(socks.get(g) ?? []), ws])), getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  let n = 0;
  const gateway = {
    plugin: "test",
    run: async () => {
      await send(++n);
      return { accountId: "acc", projectId: "p1", messageId: `m${n}` };
    },
  };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {}, touch() {} }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const issue = async (name: string, perms: Perm[], target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: target ? "cloud-user" : "local", name, ...(target ? { product: "hark" } : {}), scope: target ? { kind: "room", channel: G1 } : { kind: "workspace", id: WS }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  // from 给令牌 id 时以那把外接令牌发 (接力深度 1), 否则以人发
  const say = async (ids: string[], text: string, from?: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) }, from ? { hop: 1 } : {});
    const src = from ? { source: { id: ctxMention(from), name: from, type: CTX_SOURCE_TYPE } } : { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER };
    const ev = await t.core.pipeline.fromInput(input, src as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const receipts = async (head: number): Promise<Envelope[]> => (await t.core.store.since(head, 100)).filter((e) => e.reply && e.mentions?.length && e.source?.id.startsWith("ctx:") && !e.data?.card);
  return { ...t, ctx, host, issue, say, receipts };
}

test("人 @ 桥接 Agent: 落定时收一条 @ 他的回执, 引用那条 @, 带状态与最后一段回复; 重复落定不重发", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const head = await t.core.store.head();
  const seq = await t.say([hark], "@Hark 修一下");
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "改好了, 见 PR #1" }], true);
  await t.ctx.bridgeEnd("gw", "m1");
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  const got = await t.receipts(head);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0]!.mentions, [ISSUER]);
  assert.equal(got[0]!.reply?.seq, seq);
  assert.equal(got[0]!.source.id, ctxMention(hark));
  const text = eventText(got[0]!);
  assert.match(text, /Hark 已完成 · 用时 1 分/);
  assert.match(text, /> 改好了, 见 PR #1/);
});

test("读写 Agent 派的活: 回执 @ ctx:<它>, 它的 listen 被触发, 接力深度不加一层", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const head = await t.core.store.head();
  await t.say([hark], "@Hark 做 A", pm);
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "A 完成" }], true);
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  const got = await t.receipts(head);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0]!.mentions, [ctxMention(pm)]);
  assert.equal(got[0]!.hop, 1);
  assert.ok(ctxTriggered(got[0]!, pm), "PM 的 ctx listen 收得到");
});

test("出错的回合也回执, 带原因", async () => {
  const t = setup((n) => {
    if (n === 1) throw new Error("socket hang up");
  });
  const hark = await t.issue("Hark", ["read"], TARGET);
  const head = await t.core.store.head();
  await t.say([hark], "@Hark 一");
  await tick();
  const failed = await t.receipts(head);
  assert.equal(failed.length, 1);
  assert.match(eventText(failed[0]!), /Hark 出错/);
  assert.match(eventText(failed[0]!), /原因: /);
});

test("判出错后迟到成功 (#790): 先回一条出错, 落定时再补一条已完成; 同状态不重发", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const head = await t.core.store.head();
  await t.say([hark], "@Hark 修一下");
  await t.ctx.bridged("gw", "m1", [], false, "超过 30 分钟仍未回完");
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "其实做完了" }], true);
  await t.ctx.bridgeEnd("gw", "m1");
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  const got = (await t.receipts(head)).map(eventText);
  assert.equal(got.length, 2);
  assert.match(got[0]!, /Hark 出错/);
  assert.match(got[1]!, /Hark 已完成[\s\S]*其实做完了/);
});

test("桥接 Agent 派的活: 回执 @ 它 (转进它的对话), 它因回执跑的那一回合不再回执, 不会来回 @", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const pm = await t.issue("PM 桥接", ["read"], { ...TARGET, agentId: "a2" });
  const head = await t.core.store.head();
  await t.say([hark], "@Hark 做 A", pm);
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "A 好了" }], true);
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  const first = await t.receipts(head);
  assert.deepEqual(first.map((e) => e.mentions), [[ctxMention(pm)]]);
  assert.ok(t.ctx.store.bridgeOf(pm, first[0]!.seq), "回执转给了 PM 的网关");
  await t.ctx.bridged("gw", "m2", [{ type: "markdown", text: "收到" }], true);
  await t.ctx.bridgeEnd("gw", "m2");
  await tick();
  assert.equal((await t.receipts(head)).length, 1);
  // #1228: PM 因回执跑的那一回合不该回执, 不进它的分母
  const now = Date.now();
  const s = await receiptStatsLoad(t.core, { uid: OWNER_UID, since: now - 86_400_000, now });
  assert.deepEqual(s.agents.map((a) => [a.name, a.turns, a.receipts, a.missed]), [["Hark", 1, 1, []]]);
});

test("观测: 谁在听 (收过回执的人与挂着订阅的连接), 回执数, 落定回合, 省下的等待", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const watcher = await t.issue("盯梢脚本", ["read"]);
  const ws = { send() {}, close() {}, deserializeAttachment: () => ({ ctx: watcher, stream: { kinds: ["op_state"], agents: [hark] } }) } as unknown as WebSocket;
  t.host.acceptWebSocket(ws, [CTX_STREAM_TAG]);
  await t.say([hark], "@Hark 一");
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "好" }], true);
  await t.ctx.bridgeEnd("gw", "m1");
  await t.say([hark], "@Hark 二", pm);
  await t.ctx.bridged("gw", "m2", [{ type: "markdown", text: "好" }], true);
  await t.ctx.bridgeEnd("gw", "m2");
  await tick();
  const now = Date.now();
  const s: ReceiptStats = await receiptStatsLoad(t.core, { uid: OWNER_UID, since: now - 86_400_000, now });
  assert.equal(s.agents.length, 1);
  const a = s.agents[0]!;
  assert.deepEqual([a.agent, a.name, a.room, a.turns, a.receipts, a.missed, a.live], [hark, "Hark", G1, 2, 2, [], 1]);
  assert.ok(a.savedMs >= 0);
  assert.deepEqual(a.listeners.map((l) => [l.name, l.via, l.receipts]).sort(), [[ISSUER, "receipt", 1], ["PM", "receipt", 1], ["盯梢脚本", "sub", 0]].sort());
});

test("#1228 分母: 窗口起点前落定的不算; 并成一回合的几条 @ 算一回合; 落定没走回执的列进 missed", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  await t.say([hark], "@Hark 一");
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "好" }], true);
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  const cut = Date.now();
  await tick();
  // 还没回调时又 @ 了两次: 网关并成一回合 (m3 那次回调把 m2 一起落定), 回执只引用回调那条
  await t.say([hark], "@Hark 二");
  await t.say([hark], "@Hark 三");
  await t.ctx.bridged("gw", "m3", [{ type: "markdown", text: "二三都好了" }], true);
  await t.ctx.bridgeEnd("gw", "m3");
  // 绕过落定 (只改表): 应回执却没发, 统计要列出它
  const lost = await t.say([hark], "@Hark 四");
  await t.ctx.bridged("gw", "m4", [{ type: "markdown", text: "好" }], true);
  t.ctx.store.bridgeEnd(t.ctx.store.bridgeByMid("gw", "m4")!);
  await tick();
  const now = Date.now();
  const all = (await receiptStatsLoad(t.core, { uid: OWNER_UID, since: now - 86_400_000, now })).agents[0]!;
  assert.deepEqual([all.turns, all.receipts, all.missed], [3, 2, [lost]]);
  const after = (await receiptStatsLoad(t.core, { uid: OWNER_UID, since: cut, now })).agents[0]!;
  assert.deepEqual([after.turns, after.receipts, after.missed], [2, 1, [lost]]);
});

test("#1228 回执里的最后一段回复跳过只有链接的段", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const head = await t.core.store.head();
  await t.say([hark], "@Hark 修一下");
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "修好了, 已合入部署" }, { type: "markdown", text: "[#1219](https://github.com/o/r/pull/1219)\n- [#1209](https://github.com/o/r/issues/1209)" }], true);
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  const text = eventText((await t.receipts(head))[0]!);
  assert.match(text, /> 修好了, 已合入部署/);
  assert.doesNotMatch(text, /#1219/);
});

test("收件的 Agent 挂着收这个 Agent 派活状态的订阅: 落定帧推到, 不再落回执消息, 观测不记漏发; 订阅不含它照发", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const frames: string[] = [];
  const sub = (agents?: string[]) => ({ send: (f: string) => frames.push(f), close() {}, deserializeAttachment: () => ({ ctx: pm, stream: { kinds: ["op_state"], ...(agents ? { agents } : {}) } }) }) as unknown as WebSocket;
  t.host.acceptWebSocket(sub(["别人"]), [CTX_STREAM_TAG]);
  let head = await t.core.store.head();
  await t.say([hark], "@Hark 一", pm);
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "一完成" }], true);
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  assert.equal((await t.receipts(head)).length, 1, "订阅不含 Hark: 照发回执");
  t.host.acceptWebSocket(sub(), [CTX_STREAM_TAG]);
  head = await t.core.store.head();
  frames.length = 0;
  await t.say([hark], "@Hark 二", pm);
  await t.ctx.bridged("gw", "m2", [{ type: "markdown", text: "二完成" }], true);
  await t.ctx.bridgeEnd("gw", "m2");
  await tick();
  assert.equal((await t.receipts(head)).length, 0, "挂着订阅: 不落回执");
  assert.ok(frames.some((f) => f.includes("op_state") && f.includes('"done"')), "落定帧推给了 PM 的订阅");
  const now = Date.now();
  const s: ReceiptStats = await receiptStatsLoad(t.core, { uid: OWNER_UID, since: now - 86_400_000, now });
  const a = s.agents.find((x) => x.agent === hark)!;
  assert.deepEqual([a.turns, a.receipts, a.missed], [1, 1, []]);
});
