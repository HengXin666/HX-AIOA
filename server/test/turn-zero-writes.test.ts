import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type CloudMessage, type CtxGrantTarget, type Envelope, type EventInput, type MsgCard, type MsgCardPart, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { bridgeSeed, fireBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook } from "../src/cloud-agent/webhook";
import { CtxService } from "../src/ctx/service";
import { SenderStore } from "../src/senders";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// #1350: 回合卡进行中的中间版零行写 (只有开张与落定落库); 休眠丢了中间版时落定前按网关会话重建, 落定的卡不缺回复
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const T0 = Date.now();
const STEP_MS = 15_000;
const md = (text: string): MsgCardPart[] => [{ type: "markdown", text }];

// 一个 DO 实例: 同一个 sql 再调一次就是休眠后重新唤醒 (内存全新, 库照旧)
function setup(sql: SqlStorage, msgs: CloudMessage[]) {
  const t = chatCore([ISSUER, PEER], sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  let n = 0;
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  Object.assign(t.core.presence, { touch: () => undefined });
  // 真 Hub 的落库前登记发送者 (最近出现只在内存) 与 DO 共用闹钟 (记下排了什么)
  const timers: string[] = [];
  Object.assign(t.core.pipeline, { senders: new SenderStore(t.sql), timers: { set: async (k: string) => void timers.push(k) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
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
    await new Promise((r) => setTimeout(r, 20));
    return ev.seq;
  };
  // 盯梢行只在内存 (#1367): 新实例按开着的回合推出来
  const wstore = new WatchStore<BridgeWatch>(() => bridgeSeed(ctx.store.openTurns(), () => ({ uid: ISSUER, agentId: "a1", accountId: "acc", projectId: "p1" })));
  const pctx = { core: () => t.core, timers: { set: async () => undefined, clear: async () => undefined } } as never;
  const asked = { n: 0 };
  // #1407 起回调后先试交 VPS (要 direct 与 hookSecrets): 没配回调地址就留在 CF 轮询, 本测只看轮询; 取附件走 fetch, 仍不该发生
  const svc = { uid: ISSUER, messages: async () => (asked.n++, msgs), direct: async () => ({ base: "https://cloud.test", token: "tk" }), hookSecrets: async () => null, fetch: async () => { throw new Error("不该取附件"); } };
  const sent = { messageId: "m1", agentId: "a1", accountId: "acc", projectId: "p1", text: "转发" };
  const hook = () => bridgeHook(svc as never, { bridges: wstore, ctx: pctx } as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", status: "done" }, sent);
  const cards = (id: string) => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${id}` && e.kind === "event" && !!e.data.card);
  return { ...t, ctx, grant, say, timers, hook, cards, asked, fire: (at: number) => fireBridge(() => svc as never, wstore, pctx, at) };
}

const cardOf = (ev: Envelope | undefined): MsgCard => (ev?.kind === "event" ? ev.data.card! : ({ state: "going", parts: [] } as MsgCard));
const texts = (c: MsgCard) => c.parts.flatMap((p) => (p.type === "markdown" ? [p.text] : []));

async function at<T>(now: number, fn: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => now;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

test("桥接一回合: 开张后 20 步进行中 (动态 + 接回复, 5 分钟) 一行不写, 不排闹钟; 落定原地写不换 seq (#1463), 卡里回复齐全", async () => {
  const t = setup(memSql(), []);
  const hark = await t.grant();
  await t.say(hark, "@Hark 跑个长任务");
  await at(T0, () => t.ctx.bridgeDoing("gw", "m1", "正在思考"));
  await at(T0 + 1000, () => t.ctx.bridged("gw", "m1", md("r0"), true));
  const opened = t.cards(hark)[0]!;
  const w = meterWrites(t.sql);
  for (let i = 1; i <= 20; i++) {
    const now = T0 + i * STEP_MS;
    if (i % 2) assert.equal(await at(now, () => t.ctx.bridgeDoing("gw", "m1", `正在执行 step${i}`)), true);
    else assert.equal(await at(now, () => t.ctx.bridgeMore("gw", "m1", { op: "append", parts: md(`r${i / 2}`) })), true);
  }
  assert.deepEqual(w.by, {}, "进行中零行写 (按表)");
  assert.deepEqual(t.timers, [], "不排进度卡闹钟");
  assert.equal(t.ctx.store.bridgeByMid("gw", "m1")?.live, "正在执行 step19", "动态在内存里读得到");
  assert.equal(t.ctx.store.bridgeByMid("gw", "m1")?.done, T0 + 20 * STEP_MS, "盯梢最近回复时间在内存里读得到");
  const live = t.cards(hark)[0]!;
  assert.equal(live.seq, opened.seq, "补拉读到的是同 seq 的最新版");
  assert.deepEqual(texts(cardOf(live)), ["r0", ...Array.from({ length: 10 }, (_, i) => `r${i + 1}`)]);
  await at(T0 + 21 * STEP_MS, () => t.ctx.bridgeEnd("gw", "m1"));
  assert.ok(w.total() > 0, "落定落库");
  const done = t.cards(hark);
  assert.equal(done.length, 1);
  assert.equal(done[0]!.seq, opened.seq, "落定原地写, seq 不变 (#1463)");
  assert.ok((done[0]!.rev ?? 0) > opened.seq, "记了 rev, 补拉游标靠它");
  assert.equal(cardOf(done[0]).state, "done");
  assert.deepEqual(texts(cardOf(done[0])), ["r0", ...Array.from({ length: 10 }, (_, i) => `r${i + 1}`)]);
});

test("休眠丢了中间版: 新实例接着盯, 落定前按网关会话重建, 落定的卡回复齐全不重复", async () => {
  const sql = memSql();
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", text: string) => msgs.push(normalizeMessage({ id, role, text, createdAt: msgs.length + 1 }));
  const a = setup(sql, msgs);
  const hark = await a.grant();
  await a.say(hark, "@Hark 跑个长任务");
  add("m1", "user", "转发");
  add("r1", "assistant", "第一段");
  await at(T0, () => a.hook());
  add("r2", "assistant", "第二段");
  add("r3", "assistant", "第三段");
  await at(T0 + 61_000, () => a.fire(T0 + 61_000));
  assert.deepEqual(texts(cardOf(a.cards(hark)[0])), ["第一段", "第二段", "第三段"], "休眠前在内存里接上了");
  // 休眠: 内存全丢, 库里是开张那版
  const b = setup(sql, msgs);
  assert.deepEqual(texts(cardOf(b.cards(hark)[0])), ["第一段"], "库里只有开张那版");
  add("r4", "assistant", "第四段");
  add("u2", "user", "下一句");
  await at(T0 + 122_000, () => b.fire(T0 + 122_000));
  const done = b.cards(hark);
  assert.equal(done.length, 1);
  assert.equal(cardOf(done[0]).state, "done");
  assert.deepEqual(texts(cardOf(done[0])), ["第一段", "第二段", "第三段", "第四段"], "重建后落定, 回复齐全不重复");
  assert.equal(b.ctx.store.bridgeByMid("gw", "m1")?.state, "replied");
});

test("没休眠时落定不重建 (不多取一次会话)", async () => {
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", text: string) => msgs.push(normalizeMessage({ id, role, text, createdAt: msgs.length + 1 }));
  const a = setup(memSql(), msgs);
  const hark = await a.grant();
  await a.say(hark, "@Hark 跑个长任务");
  add("m1", "user", "转发");
  add("r1", "assistant", "第一段");
  await at(T0, () => a.hook());
  add("r2", "assistant", "第二段");
  add("u2", "user", "下一句");
  a.asked.n = 0;
  await at(T0 + 61_000, () => a.fire(T0 + 61_000));
  assert.deepEqual(texts(cardOf(a.cards(hark)[0])), ["第一段", "第二段"]);
  assert.equal(cardOf(a.cards(hark)[0]).state, "done");
  assert.equal(a.asked.n, 1, "只有盯梢那一次");
});
