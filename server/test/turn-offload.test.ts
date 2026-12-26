import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, ctxSourceId, type CtxGrantTarget, type Envelope, type EventInput, type MsgCard, type MsgCardPart, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { LiveTurns, NS_TURNS, TURN_LIVE_ASPECTS } from "../src/cloud-agent/turn-live";
import { CtxService } from "../src/ctx/service";
import { replayTurns } from "../src/ctx/turn-store";
import { ApiFail } from "../src/http";
import { SenderStore } from "../src/senders";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";

// #22166: 回合过程状态 (开张卡, 段落, 动态, 回执) 存插件后端 (主人 VPS 的 pstore, 切点 store.vps.call), 实时走临时帧; ev 每回合只插一行落定那条, 不删
// 对照: core (纯 CF 部署, 没有 VPS) 每回合 INSERT 3 DELETE 1 (开张插, 首段删旧插新, 回执插) 加落定原地 UPDATE
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const INS = /INSERT INTO ev\b/i;
const DEL = /DELETE FROM ev\b/i;
const md = (text: string): MsgCardPart[] => [{ type: "markdown", text }];
const texts = (c: MsgCard | undefined) => (c?.parts ?? []).flatMap((p) => (p.type === "markdown" ? [p.text] : []));
const cardOf = (ev: Envelope | undefined) => (ev?.kind === "event" ? ev.data.card : undefined);

type Rec = { key: string; value: unknown; rev: number };
/** 假的 hxoad pstore (契约同 server/src/hxoa/push.ts pstoreCall): 键按 ␟ 分段, seg 空段通配; down 时同 store.vps.call 的 core 回 503。 */
export function fakePstore() {
  const ns = new Map<string, Map<string, Rec>>();
  let rev = 0;
  const st = { down: false, calls: 0, ns };
  const match = (seg: string, key: string) => {
    if (!seg) return true;
    const a = seg.split("\u001f");
    const b = key.split("\u001f");
    return a.every((s, i) => !s || s === b[i]);
  };
  const aspect = {
    plugin: "test.pstore",
    run: async (x: { ns: string; req: { op: string; keys?: string[]; records?: { key: string; value: unknown }[]; seg?: string; since?: number; limit?: number } }) => {
      st.calls += 1;
      if (st.down) throw new ApiFail(503, "vps_store", "没有可用的 VPS 存储");
      const m = ns.get(x.ns) ?? new Map<string, Rec>();
      ns.set(x.ns, m);
      const r = x.req;
      if (r.op === "put") return { revs: (r.records ?? []).map((y) => (m.set(y.key, { key: y.key, value: structuredClone(y.value), rev: ++rev }), rev)) };
      if (r.op === "get") return { records: (r.keys ?? []).flatMap((k) => (m.has(k) ? [m.get(k)!] : [])) };
      if (r.op === "list") {
        const all = [...m.values()].filter((y) => y.rev > (r.since ?? 0) && match(r.seg ?? "", y.key)).sort((p, q) => p.rev - q.rev);
        return { records: all.slice(0, r.limit), more: all.length > (r.limit ?? 0) };
      }
      let n = 0;
      for (const k of [...m.keys()]) if (match(r.seg ?? "", k)) (m.delete(k), (n += 1));
      return { n };
    },
  };
  return { st, aspect, live: () => [...(ns.get(NS_TURNS)?.values() ?? [])] };
}

// 一个 DO 实例: 同一个 sql 与同一个 pstore 再调一次就是休眠后重新唤醒 (内存全新, 库与 VPS 照旧)
function setup(sql: SqlStorage, opt: { plugin: boolean; store?: ReturnType<typeof fakePstore> }) {
  const t = chatCore([ISSUER, PEER], sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  let n = 0;
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: `m${++n}` }) };
  const store = opt.store ?? fakePstore();
  const hub = { turns: new LiveTurns() };
  const pctx = { core: () => t.core } as never;
  const bind = (p: string) => {
    const adv = (TURN_LIVE_ASPECTS as Record<string, (s: unknown, jp: unknown, next: unknown, c: unknown) => unknown>)[p];
    return adv ? [{ plugin: "hengxin666.cloud-agent", run: (input: unknown, next: unknown, jp: object) => adv(hub, { point: p, input, ...jp }, next, pctx) }] : [];
  };
  const aspects = (p: string) => (p === "agent.session.send" ? [gateway] : p === "store.vps.call" && opt.plugin ? [store.aspect] : opt.plugin ? bind(p) : []);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects } });
  Object.assign(t.core.presence, { touch: () => undefined, snapshot: () => undefined });
  Object.assign(t.core.pipeline, { senders: new SenderStore(t.sql) });
  // 推送对照 (#22166 推送不变): 厂商推送一律经 Pipeline.push; ev 帧经 deliverEv (人的设备与 CLI 长连), @ 触发经 onSaved
  const pushes: unknown[] = [];
  const evFrames: Envelope[] = [];
  const triggers: Envelope[] = [];
  Object.assign(t.core.pipeline, { push: async (job: unknown) => (pushes.push(job), { via: [] }) });
  const deliver = t.core.sockets.deliverEv.bind(t.core.sockets);
  t.core.sockets.deliverEv = (ev: Envelope) => (evFrames.push(structuredClone(ev)), deliver(ev));
  t.core.pipeline.onSaved = (ev) => {
    if (ev.mentions?.length) triggers.push(ev);
    ctx.onSaved(ev);
  };
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  // 主人的 v1 连接 (看得到这个群): 看临时帧
  const peerWs = t.connect({});
  const grant = async () => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: TARGET });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  const say = async (id: string, text: string, by = PEER) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${by}`, name: by, type: "user" }, by } as never, ROUTE_ROOM);
    await new Promise((r) => setTimeout(r, 20));
    return ev;
  };
  const roomMsgs = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => !e.deleted);
  return { ...t, ctx, hub, store, grant, say, pushes, evFrames, triggers, peerWs, roomMsgs };
}

/** 包住 exec 数 ev 的 INSERT 与 DELETE 语句 (del 是语句数, 不论删了几行; gone 是真删掉的行)。 */
function countEv(sql: SqlStorage) {
  const log: string[] = [];
  let gone = 0;
  const raw = sql.exec.bind(sql);
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      const r = raw(q, ...b);
      if (INS.test(q) || DEL.test(q)) log.push(q);
      if (DEL.test(q)) gone += /\breturning\b/i.test(q) ? r.toArray().length : r.rowsWritten;
      return r;
    },
  });
  return { ins: () => log.filter((q) => INS.test(q)).length, del: () => log.filter((q) => DEL.test(q)).length, gone: () => gone };
}

/** 一整个桥接回合: 转发 → 开张 (动态) → 回调首段 → 盯梢接两段 → 动态 → 落定 (回执)。 */
async function fullTurn(t: ReturnType<typeof setup>) {
  const hark = await t.grant();
  const ask = await t.say(hark, "@Hark 跑个长任务");
  const c = countEv(t.sql);
  t.evFrames.length = 0;
  t.triggers.length = 0;
  await t.ctx.bridgeDoing("gw", "m1", "正在思考");
  await t.ctx.bridged("gw", "m1", md("第一段"), true);
  await t.ctx.bridgeMore("gw", "m1", { op: "append", parts: md("第二段") });
  await t.ctx.bridgeMore("gw", "m1", { op: "append", parts: md("第三段") });
  await t.ctx.bridgeDoing("gw", "m1", "正在执行 pnpm test");
  const mid = { ins: c.ins(), del: c.del() };
  await t.ctx.bridgeEnd("gw", "m1");
  await new Promise((r) => setTimeout(r, 20));
  return { hark, ask, ins: c.ins(), del: c.del(), gone: c.gone(), mid };
}

const atPeer = (evs: Envelope[]) => evs.filter((e) => e.mentions?.includes(PEER));

test("core (没有 VPS): 一回合 INSERT 3, DELETE 语句 3 (删掉 1 行), 回执单发一条 @ 起回合的人 (改前的数)", async () => {
  const t = setup(memSql(), { plugin: false });
  const r = await fullTurn(t);
  assert.deepEqual({ ins: r.ins, del: r.del, gone: r.gone }, { ins: 3, del: 3, gone: 1 }, "开张插 (先删 0 行), 首段删旧插新, 回执插 (先删 0 行); 落定原地 UPDATE");
  const msgs = t.roomMsgs().filter((e) => e.seq > r.ask.seq);
  assert.equal(msgs.length, 2, "回合卡 + 回执");
  assert.deepEqual(texts(cardOf(msgs[0])), ["第一段", "第二段", "第三段"]);
  assert.equal(atPeer(t.triggers).length, 1, "回执 @ 起回合的人一次");
  assert.deepEqual(t.pushes, [], "回合卡与回执的路由只走长连接, 不走厂商推送");
});

test("插件 (VPS 在): 一回合 INSERT 1 DELETE 0; 进行中只发临时帧; 落定那条带回执的 @, 推送与 @ 触发同 core", async () => {
  const core = setup(memSql(), { plugin: false });
  const base = await fullTurn(core);
  const t = setup(memSql(), { plugin: true });
  const r = await fullTurn(t);
  assert.deepEqual(r.mid, { ins: 0, del: 0 }, "开张, 首段, 后续段, 动态: ev 一行不写");
  assert.deepEqual({ ins: r.ins, del: r.del }, { ins: 1, del: 0 }, "落定只插一行, 不发 DELETE");
  const msgs = t.roomMsgs().filter((e) => e.seq > r.ask.seq);
  assert.equal(msgs.length, 1, "群里这一回合只有一条原生消息");
  const card = msgs[0]!;
  assert.equal(cardOf(card)?.state, "done");
  assert.deepEqual(texts(cardOf(card)), texts(cardOf(core.roomMsgs().find((e) => e.dedupeKey?.startsWith("bridge:")))), "卡内容与 core 一致");
  assert.equal(card.reply?.seq, r.ask.seq, "引用起回合那条 @");
  assert.equal(card.dedupeKey, `bridge:${r.ask.seq}`, "同去重键");
  assert.deepEqual(card.route, core.roomMsgs().find((e) => e.dedupeKey?.startsWith("bridge:"))?.route, "同路由");
  assert.ok(card.seq > Math.max(...t.roomMsgs().filter((e) => e.id !== card.id).map((e) => e.seq)), "落定那条在群流最后 (core 回执的位置)");
  // 推送对照: 厂商推送都没有; @ 起回合的人的 ev 帧与 @ 触发各一次, 都是新消息 (安卓按新消息提醒), 同一时刻 (落定这一步)
  assert.deepEqual(t.pushes, core.pushes);
  assert.equal(atPeer(t.evFrames).length, atPeer(core.evFrames).length);
  assert.equal(atPeer(t.triggers).length, atPeer(core.triggers).length);
  assert.equal(atPeer(t.evFrames)[0]!.id, card.id);
  assert.equal(card.kind === "event" && card.data.rcpt?.seq, r.ask.seq, "回执并进卡 (data.rcpt), 不再另发");
  // 临时帧: 群里的人收到了 "正在…" 与段落, 落定后 turn_gone; 都不带 seq
  const turnFrames = t.peerWs.frames.filter((f) => f.t === "turn") as { turns: { ev: Envelope }[] }[];
  assert.ok(turnFrames.length >= 5, `收到 ${turnFrames.length} 帧`);
  assert.ok(turnFrames.every((f) => f.turns.every((x) => x.ev.seq === 0)));
  assert.equal(turnFrames.at(-1)!.turns[0]!.ev.kind === "event" && (turnFrames.at(-1)!.turns[0]!.ev as Extract<Envelope, { kind: "event" }>).data.card?.face?.live, "正在执行 pnpm test");
  assert.ok(t.peerWs.frames.some((f) => f.t === "turn_gone"));
  assert.equal(t.store.live().length, 0, "落定后 VPS 上的副本删掉");
});

test("刷新 (GET turns) 与休眠 (DO 醒来): 进行中的卡从 VPS 拉回, 「正在…」还在; 醒来后落定前同 core 一样按网关会话重建", async () => {
  const sql = memSql();
  const vps = fakePstore();
  const a = setup(sql, { plugin: true, store: vps });
  const hark = await a.grant();
  const ask = await a.say(hark, "@Hark 跑个长任务");
  await a.ctx.bridgeDoing("gw", "m1", "正在思考");
  await a.ctx.bridged("gw", "m1", md("第一段"), true);
  const got = await replayTurns(a.core, PEER, G1);
  assert.equal(got.length, 1, "刷新取到进行中的卡");
  assert.equal(got[0]!.key, `${ctxSourceId(hark)}|bridge:${ask.seq}`);
  assert.deepEqual(texts(cardOf(got[0]!.ev)), ["第一段"]);
  // 休眠: 内存全丢, 库与 VPS 照旧
  const b = setup(sql, { plugin: true, store: vps });
  const woke = await replayTurns(b.core, PEER, G1);
  assert.equal(woke.length, 1, "醒来从 VPS 拉回");
  assert.equal(cardOf(woke[0]!.ev)?.state, "going", "「正在…」卡还在");
  const { bridgeLost } = await import("../src/cloud-agent/turn-rebuild");
  assert.ok(await bridgeLost(b.core, "gw", "m1"), "拉回的卡不是本实例写的: 落定前按网关会话重建 (同 core 冷唤醒)");
  const c = countEv(b.sql);
  await b.ctx.bridgeMore("gw", "m1", { op: "append", parts: md("第二段") });
  await b.ctx.bridgeEnd("gw", "m1");
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual({ ins: c.ins(), del: c.del() }, { ins: 1, del: 0 });
  const done = b.roomMsgs().filter((e) => e.seq > ask.seq);
  assert.equal(done.length, 1);
  assert.deepEqual(texts(cardOf(done[0])), ["第一段", "第二段"]);
  assert.equal(vps.live().length, 0);
});

test("VPS 不通: 新回合照 core 写 ev; 进行中掉线的回合整回合退回 ev, 临时卡撤掉, 不丢段", async () => {
  const vps = fakePstore();
  vps.st.down = true;
  const t = setup(memSql(), { plugin: true, store: vps });
  const r = await fullTurn(t);
  assert.deepEqual({ ins: r.ins, del: r.del, gone: r.gone }, { ins: 3, del: 3, gone: 1 }, "同 core");
  assert.equal(t.peerWs.frames.filter((f) => f.t === "turn").length, 0, "不发临时帧");
  // 回合中途掉线
  const vps2 = fakePstore();
  const u = setup(memSql(), { plugin: true, store: vps2 });
  const hark = await u.grant();
  const ask = await u.say(hark, "@Hark 跑个长任务");
  await u.ctx.bridgeDoing("gw", "m1", "正在思考");
  await u.ctx.bridged("gw", "m1", md("第一段"), true);
  vps2.st.down = true;
  await u.ctx.bridgeMore("gw", "m1", { op: "append", parts: md("第二段") });
  assert.ok(u.peerWs.frames.some((f) => f.t === "turn_gone"), "临时卡撤掉");
  const mid = u.roomMsgs().filter((e) => e.seq > ask.seq);
  assert.equal(mid.length, 1, "退回 ev");
  assert.deepEqual(texts(cardOf(mid[0])), ["第一段", "第二段"]);
  await u.ctx.bridgeEnd("gw", "m1");
  await new Promise((r) => setTimeout(r, 20));
  const done = u.roomMsgs().filter((e) => e.seq > ask.seq && e.dedupeKey?.startsWith("bridge:"));
  assert.equal(cardOf(done[0])?.state, "done");
});

test("回执并进卡后不来回 @: 收到它的桥接回合不再回执; 回执观测算已回执", async () => {
  const t = setup(memSql(), { plugin: true });
  const r = await fullTurn(t);
  const card = t.roomMsgs().find((e) => e.dedupeKey === `bridge:${r.ask.seq}`)!;
  const { receiptTo } = await import("../src/ctx/receipt");
  assert.equal(receiptTo(t.core, t.ctx.store.grant(r.hark)!, card, Date.now()), null, "起回合的是回执 (卡带 data.rcpt) 时不回执");
  const { receiptStatsLoad } = await import("../src/ctx/receipt-stats");
  const stats = await receiptStatsLoad(t.core, { uid: OWNER_UID, since: 0, now: Date.now() + 1000 });
  const a = stats.agents.find((x) => x.agent === r.hark);
  assert.ok(a, JSON.stringify(stats));
  assert.equal(a!.turns, 1);
  assert.equal(a!.receipts, 1);
  assert.deepEqual(a!.missed, []);
});
