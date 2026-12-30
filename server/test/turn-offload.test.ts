import assert from "node:assert/strict";
import { test } from "node:test";
import { chatConvs, ctxMention, ctxSourceId, type CtxGrantTarget, type Envelope, type EventInput, type MsgCard, type MsgCardPart, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CHAT_ROUTES } from "../src/api-chats";
import { LiveTurns, NS_TURNS, TURN_LIVE_ASPECTS } from "../src/cloud-agent/turn-live";
import { CtxService } from "../src/ctx/service";
import { replayTurns } from "../src/ctx/turn-store";
import { ApiFail } from "../src/http";
import { SenderStore } from "../src/senders";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";
import { memSql } from "./sql";

// #22166: 回合过程状态 (开张卡, 段落, 动态, 回执) 存插件后端 (主人 VPS 的 pstore, 切点 store.vps.call), 实时走临时帧;
// 主人定 (2026-12-26): 首段插 ev 1 行把位置定住, 定稿原地 UPDATE (记 rev); 每回合 INSERT 1 DELETE 0 UPDATE 1
// 回执 (#1784): 人起的回合不回执; Agent 派的活回执并进卡, 卡换一次新 seq (两条路径同); 对照: core 首段插 (先删 0 行) 加落定原地 UPDATE 1
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const INS = /INSERT INTO ev\b/i;
const DEL = /DELETE FROM ev\b/i;
const UPD = /UPDATE ev\b/i;
const SEQ = /UPDATE sqlite_sequence\b/i;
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
  // 派活的 Agent (#1784): 读写外接令牌, 回执给它
  const agent = async () => {
    const r = await ctx.store.issue(ISSUER, { kind: "local", name: "PM", scope: { kind: "room", channel: G1 }, perms: ["read", "send", "listen"], mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  const say = async (id: string, text: string, by = PEER, from?: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] }, from ? { hop: 1 } : {});
    const src = from ? { source: { id: ctxMention(from), name: "PM", type: "ctx" } } : { source: { id: `user:${by}`, name: by, type: "user" }, by };
    const ev = await t.core.pipeline.fromInput(input, src as never, ROUTE_ROOM);
    await new Promise((r) => setTimeout(r, 20));
    return ev;
  };
  const roomMsgs = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => !e.deleted);
  return { ...t, ctx, hub, store, grant, agent, say, pushes, evFrames, triggers, peerWs, roomMsgs };
}

/** 包住 exec 数 ev 的 INSERT, DELETE, UPDATE 语句 (del 是语句数, 不论删了几行; gone 是真删掉的行; upd 是 UPDATE ev 语句数, seq 是手抬 sqlite_sequence 的次数, #22729 起为 0)。 */
function countEv(sql: SqlStorage) {
  const log: string[] = [];
  let gone = 0;
  let off = false;
  const raw = sql.exec.bind(sql);
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      const r = raw(q, ...b);
      if (off) return r;
      if (INS.test(q) || DEL.test(q) || UPD.test(q) || SEQ.test(q)) log.push(q);
      if (DEL.test(q)) gone += /\breturning\b/i.test(q) ? r.toArray().length : r.rowsWritten;
      return r;
    },
  });
  const n = (re: RegExp) => log.filter((q) => re.test(q)).length;
  return { pause: (p: boolean) => void (off = p), ins: () => n(INS), del: () => n(DEL), upd: () => n(UPD), seq: () => n(SEQ), gone: () => gone };
}

/** 别人在群里说一句 (不 @ 谁), 看回合卡的位置。 */
async function chat(t: { core: { pipeline: { fromInput: (i: EventInput, o: never, r: never) => Promise<Envelope> } } }, text: string, by = PEER): Promise<Envelope> {
  const input = messageInput({ text }) as EventInput;
  input.channel = G1;
  return t.core.pipeline.fromInput(input, { source: { id: `user:${by}`, name: by, type: "user" }, by } as never, ROUTE_ROOM as never);
}

/** 一整个桥接回合: 转发 → 开张 (动态) → 回调首段 → (别人插一句) → 盯梢接两段 → 动态 → 落定 (回执)。 */
async function fullTurn(t: ReturnType<typeof setup>, o: { chat?: boolean; pm?: boolean } = {}) {
  const hark = await t.grant();
  const pm = o.pm ? await t.agent() : undefined;
  const ask = await t.say(hark, "@Hark 跑个长任务", PEER, pm);
  const c = countEv(t.sql);
  t.evFrames.length = 0;
  t.triggers.length = 0;
  await t.ctx.bridgeDoing("gw", "m1", "正在思考");
  const open = { ins: c.ins(), del: c.del(), upd: c.upd() };
  await t.ctx.bridged("gw", "m1", md("第一段"), true);
  const first = { ins: c.ins(), del: c.del(), upd: c.upd() };
  // 首段之后卡在群流里的位置 (core 是首段删旧插新的那一行, 插件是首段插的那一行)
  const pin = t.roomMsgs().find((e) => e.dedupeKey === `bridge:${ask.seq}`)?.seq ?? 0;
  c.pause(true);
  const said = o.chat ? await chat(t, "我先说一句") : null;
  c.pause(false);
  const c2 = countEv(t.sql);
  await t.ctx.bridgeMore("gw", "m1", { op: "append", parts: md("第二段") });
  await t.ctx.bridgeMore("gw", "m1", { op: "append", parts: md("第三段") });
  await t.ctx.bridgeDoing("gw", "m1", "正在执行 pnpm test");
  const mid = { ins: c.ins(), del: c.del(), upd: c.upd(), after: { ins: c2.ins(), del: c2.del(), upd: c2.upd() } };
  await t.ctx.bridgeEnd("gw", "m1");
  await new Promise((r) => setTimeout(r, 20));
  return { hark, pm, ask, said, pin, open, first, mid, ins: c.ins(), del: c.del(), upd: c.upd(), seq: c.seq(), gone: c.gone() };
}

const atPeer = (evs: Envelope[]) => evs.filter((e) => e.mentions?.includes(PEER));

test("core (没有 VPS): 人起的回合 INSERT 1, DELETE 语句 1 (删 0 行), UPDATE 1, 不回执, 不 @ 起回合的人 (开张卡只在内存, #1631; #1784)", async () => {
  const t = setup(memSql(), { plugin: false });
  const r = await fullTurn(t);
  assert.deepEqual({ ins: r.ins, del: r.del, gone: r.gone, upd: r.upd, seq: r.seq }, { ins: 1, del: 1, gone: 0, upd: 1, seq: 1 }, "开张只在内存 (预留自增号改 sqlite_sequence, #1631), 首段插 (先删 0 行); 落定原地 UPDATE (记 rev, 不手抬序列 #22729); 没有回执");
  console.log("core 每回合语句:", JSON.stringify({ open: r.open, first: r.first, total: { ins: r.ins, del: r.del, upd: r.upd, seqUpd: r.seq } }));
  const msgs = t.roomMsgs().filter((e) => e.seq > r.ask.seq);
  assert.equal(msgs.length, 1, "只有回合卡");
  assert.deepEqual(texts(cardOf(msgs[0])), ["第一段", "第二段", "第三段"]);
  assert.equal(atPeer(t.triggers).length, 0, "不 @ 起回合的人");
  assert.equal(atPeer(t.evFrames).length, 0);
  assert.deepEqual(t.pushes, [], "回合卡的路由只走长连接, 不走厂商推送");
});

test("Agent 派的活 (#1784): core 与插件都把回执并进卡, 卡换一次新 seq 顶到最新, @ 只给派活的 Agent, 不单发", async () => {
  for (const plugin of [false, true]) {
    const t = setup(memSql(), { plugin });
    const r = await fullTurn(t, { chat: true, pm: true });
    const name = plugin ? "插件" : "core";
    const msgs = t.roomMsgs().filter((e) => e.seq > r.ask.seq && e.id !== r.said!.id);
    assert.equal(msgs.length, 1, `${name}: 群里这一回合只有那张卡`);
    const card = msgs[0]!;
    assert.equal(cardOf(card)?.state, "done");
    assert.deepEqual(card.mentions, [ctxMention(r.pm!)], `${name}: 卡 @ 派活的 Agent`);
    assert.equal(card.kind === "event" && card.data.rcpt?.to, ctxMention(r.pm!));
    assert.ok(card.seq > r.said!.seq, `${name}: 卡顶到插话之后 (群里最新)`);
    assert.equal(t.triggers.filter((e) => e.mentions?.includes(ctxMention(r.pm!))).length, 1, `${name}: 派活的 Agent 被触发一次`);
    assert.equal(atPeer(t.triggers).length, 0, `${name}: 人不被 @`);
    assert.deepEqual(t.pushes, []);
    // #1861: 定稿到回执一段里定稿只记内存, 回执并进卡整条覆盖, 定稿那次原地 UPDATE 不再进库 (改前 upd 1)
    assert.deepEqual({ ins: r.ins, del: r.del, upd: r.upd }, plugin ? { ins: 2, del: 1, upd: 0 } : { ins: 2, del: 2, upd: 0 }, `${name}: 并进卡多一次删旧插新, 定稿不另写`);
  }
});

test("插件 (VPS 在): 开张只发临时帧; 首段插 1 行定位置; 后续段与动态只发临时帧; 落定原地 UPDATE; 人起的回合不回执; 整回合 INSERT 1 DELETE 0", async () => {
  const core = setup(memSql(), { plugin: false });
  const base = await fullTurn(core);
  const t = setup(memSql(), { plugin: true });
  const r = await fullTurn(t);
  assert.deepEqual(r.open, { ins: 0, del: 0, upd: 0 }, "开张 (首段之前): ev 一行不写");
  assert.deepEqual(r.first, { ins: 1, del: 0, upd: 0 }, "首段: 只插 1 行, 不发 DELETE");
  assert.deepEqual(r.mid.after, { ins: 0, del: 0, upd: 0 }, "后续段, 动态: ev 不动");
  assert.deepEqual({ ins: r.ins, del: r.del, upd: r.upd, seq: r.seq }, { ins: 1, del: 0, upd: 1, seq: 0 }, "整回合: INSERT 1 DELETE 0, 落定 UPDATE ev 1 (不手抬序列 #22729)");
  console.log("插件每回合语句:", JSON.stringify({ open: r.open, first: r.first, total: { ins: r.ins, del: r.del, upd: r.upd, seqUpd: r.seq } }));
  const msgs = t.roomMsgs().filter((e) => e.seq > r.ask.seq);
  assert.equal(msgs.length, 1, "群里这一回合只有一条原生消息");
  const card = msgs[0]!;
  const ref = core.roomMsgs().find((e) => e.dedupeKey?.startsWith("bridge:"))!;
  assert.equal(cardOf(card)?.state, "done");
  assert.deepEqual(texts(cardOf(card)), texts(cardOf(ref)), "卡内容与 core 一致");
  assert.equal(card.seq, r.pin, "落定原地写: seq 就是首段插的那一行");
  assert.ok((card.rev ?? 0) > card.seq, "落定记 rev (同 core 原地落定)");
  assert.equal(card.reply?.seq, r.ask.seq, "引用起回合那条 @");
  assert.equal(card.dedupeKey, `bridge:${r.ask.seq}`, "同去重键");
  assert.deepEqual(card.route, ref.route, "同路由");
  // 推送对照: 厂商推送都没有; 人起的回合不 @ 他 (#1784), 同 core
  assert.deepEqual(t.pushes, core.pushes);
  assert.equal(atPeer(t.evFrames).length, 0);
  assert.equal(atPeer(t.triggers).length, atPeer(core.triggers).length);
  assert.equal(card.kind === "event" && card.data.rcpt, undefined, "不回执");
  // ev 帧: 首段那一下 (同 core 首段) 与落定那一下各 1
  const cardFrames = (evs: Envelope[], dk: string) => evs.filter((e) => e.dedupeKey === dk);
  assert.equal(cardFrames(t.evFrames, card.dedupeKey!).length, 2, "首段 + 落定");
  assert.ok(cardFrames(core.evFrames, ref.dedupeKey!).length >= 2);
  // 临时帧: 开张那帧还没有 seq, 首段之后带着那一行的 seq (客户端原地盖上它); 落定后 turn_gone
  const turnFrames = t.peerWs.frames.filter((f) => f.t === "turn") as { turns: { ev: Envelope }[] }[];
  assert.ok(turnFrames.length >= 5, `收到 ${turnFrames.length} 帧`);
  assert.equal(turnFrames[0]!.turns[0]!.ev.seq, 0, "开张: 还不在 ev");
  assert.ok(turnFrames.slice(1).every((f) => f.turns.every((x) => x.ev.seq === card.seq)), "首段之后: 同那一行的 seq");
  assert.equal(turnFrames.at(-1)!.turns[0]!.ev.kind === "event" && (turnFrames.at(-1)!.turns[0]!.ev as Extract<Envelope, { kind: "event" }>).data.card?.face?.live, "正在执行 pnpm test");
  assert.ok(t.peerWs.frames.some((f) => f.t === "turn_gone"));
  assert.equal(t.store.live().length, 0, "落定后 VPS 上的副本删掉");
  void base;
});

test("位置同 core: 首段之后别人插的话在卡后面, 落定后卡不挪; 每回合群里 1 条", async () => {
  for (const plugin of [false, true]) {
    const t = setup(memSql(), { plugin });
    const r = await fullTurn(t, { chat: true });
    const card = t.roomMsgs().find((e) => e.dedupeKey === `bridge:${r.ask.seq}`)!;
    assert.equal(card.seq, r.pin, `${plugin ? "插件" : "core"}: 卡停在首段那一刻的位置`);
    assert.ok(card.seq < r.said!.seq, `${plugin ? "插件" : "core"}: 插话在卡后面`);
    assert.equal(cardOf(card)?.state, "done");
    const turnMsgs = t.roomMsgs().filter((e) => e.seq > r.ask.seq && e.id !== r.said!.id);
    assert.equal(turnMsgs.length, 1, `${plugin ? "插件" : "core"}: 人起的回合不回执 (#1784), 1 条`);
    if (plugin) assert.deepEqual({ ins: r.ins, del: r.del, upd: r.upd }, { ins: 1, del: 0, upd: 1 });
  }
});

test("刷新 (GET turns) 与休眠 (DO 醒来): 进行中的卡从 VPS 拉回, 盖在首段那一行上; 醒来后落定前同 core 一样按网关会话重建", async () => {
  const sql = memSql();
  const vps = fakePstore();
  const a = setup(sql, { plugin: true, store: vps });
  const hark = await a.grant();
  const ask = await a.say(hark, "@Hark 跑个长任务");
  await a.ctx.bridgeDoing("gw", "m1", "正在思考");
  const opening = await replayTurns(a.core, PEER, G1);
  assert.equal(opening.length, 1, "首段之前刷新: 取到开张卡");
  assert.equal(opening[0]!.ev.seq, 0, "还不在 ev");
  await a.ctx.bridged("gw", "m1", md("第一段"), true);
  await a.ctx.bridgeMore("gw", "m1", { op: "append", parts: md("第二段") });
  const row = a.roomMsgs().find((e) => e.dedupeKey === `bridge:${ask.seq}`)!;
  assert.deepEqual(texts(cardOf(row)), ["第一段"], "ev 那一行停在首段");
  const got = await replayTurns(a.core, PEER, G1);
  assert.equal(got.length, 1, "刷新取到进行中的卡");
  assert.equal(got[0]!.key, `${ctxSourceId(hark)}|bridge:${ask.seq}`);
  assert.equal(got[0]!.ev.seq, row.seq, "同那一行的 seq (客户端原地盖上)");
  assert.equal(got[0]!.ev.id, row.id);
  assert.deepEqual(texts(cardOf(got[0]!.ev)), ["第一段", "第二段"]);
  // 休眠: 内存全丢, 库与 VPS 照旧; 醒来同 Hub 构造先拉回桥接叠层 (#1869 起登记行也在里面)
  const b = setup(sql, { plugin: true, store: vps });
  await (await import("../src/ctx/bridge-sync")).warmBridge(b.core as never, b.ctx.store);
  const woke = await replayTurns(b.core, PEER, G1);
  assert.equal(woke.length, 1, "醒来从 VPS 拉回");
  assert.equal(cardOf(woke[0]!.ev)?.state, "going", "「正在…」卡还在");
  assert.equal(woke[0]!.ev.seq, row.seq);
  assert.deepEqual(texts(cardOf(woke[0]!.ev)), ["第一段", "第二段"], "首段之后的段在 VPS, 没丢");
  const { bridgeLost } = await import("../src/cloud-agent/turn-rebuild");
  assert.ok(await bridgeLost(b.core, "gw", "m1"), "拉回的卡不是本实例写的: 落定前按网关会话重建 (同 core 冷唤醒)");
  const c = countEv(b.sql);
  await b.ctx.bridgeMore("gw", "m1", { op: "append", parts: md("第三段") });
  await b.ctx.bridgeEnd("gw", "m1");
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual({ ins: c.ins(), del: c.del(), upd: c.upd() }, { ins: 0, del: 0, upd: 1 }, "醒来后: 落定原地写那一行");
  const done = b.roomMsgs().filter((e) => e.seq > ask.seq);
  assert.equal(done.length, 1);
  assert.equal(done[0]!.seq, row.seq);
  assert.deepEqual(texts(cardOf(done[0])), ["第一段", "第二段", "第三段"]);
  assert.equal(vps.live().length, 0);
});

test("VPS 不通: 新回合照 core 写 ev; 进行中掉线的回合整回合退回 ev (首段那一行原地写, 不删), 临时卡撤掉, 不丢段", async () => {
  const vps = fakePstore();
  vps.st.down = true;
  const t = setup(memSql(), { plugin: true, store: vps });
  const r = await fullTurn(t);
  assert.deepEqual({ ins: r.ins, del: r.del, gone: r.gone }, { ins: 1, del: 1, gone: 0 }, "同 core (开张卡只在内存, #1631)");
  assert.equal(t.peerWs.frames.filter((f) => f.t === "turn").length, 0, "不发临时帧");
  // 回合中途掉线 (首段之后)
  const vps2 = fakePstore();
  const u = setup(memSql(), { plugin: true, store: vps2 });
  const hark = await u.grant();
  const ask = await u.say(hark, "@Hark 跑个长任务");
  await u.ctx.bridgeDoing("gw", "m1", "正在思考");
  await u.ctx.bridged("gw", "m1", md("第一段"), true);
  const pin = u.roomMsgs().find((e) => e.dedupeKey === `bridge:${ask.seq}`)!.seq;
  vps2.st.down = true;
  const c = countEv(u.sql);
  await u.ctx.bridgeMore("gw", "m1", { op: "append", parts: md("第二段") });
  assert.ok(u.peerWs.frames.some((f) => f.t === "turn_gone"), "临时卡撤掉");
  const mid = u.roomMsgs().filter((e) => e.seq > ask.seq);
  assert.equal(mid.length, 1, "退回 ev");
  assert.equal(mid[0]!.seq, pin, "同一行");
  assert.deepEqual(texts(cardOf(mid[0])), ["第一段", "第二段"]);
  await u.ctx.bridgeEnd("gw", "m1");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(c.gone(), 0, "退回也不删那一行 (首段那一行原地写; 退回后这一回合就是 core)");
  const done = u.roomMsgs().filter((e) => e.seq > ask.seq && e.dedupeKey?.startsWith("bridge:"));
  assert.equal(cardOf(done[0])?.state, "done");
  assert.equal(done[0]!.seq, pin);
  // 首段之前掉线: 开张卡还不在 ev, 退回时照 core 插
  const vps3 = fakePstore();
  const w = setup(memSql(), { plugin: true, store: vps3 });
  const h3 = await w.grant();
  const a3 = await w.say(h3, "@Hark 跑个长任务");
  await w.ctx.bridgeDoing("gw", "m1", "正在思考");
  vps3.st.down = true;
  await w.ctx.bridged("gw", "m1", md("第一段"), true);
  await w.ctx.bridgeEnd("gw", "m1");
  await new Promise((r) => setTimeout(r, 20));
  const d3 = w.roomMsgs().filter((e) => e.seq > a3.seq && e.dedupeKey?.startsWith("bridge:"));
  assert.equal(d3.length, 1);
  assert.deepEqual(texts(cardOf(d3[0])), ["第一段"]);
  assert.equal(cardOf(d3[0])?.state, "done");
});

test("长回合拆出 #2: 第一张首段插 1 行, #2 进行中只在 VPS, 落定时插; 第一张原地落定", async () => {
  for (const plugin of [false, true]) await longTurn(plugin);
});

async function longTurn(plugin: boolean) {
  const t = setup(memSql(), { plugin });
  const hark = await t.grant();
  const ask = await t.say(hark, "@Hark 跑个长任务");
  const c = countEv(t.sql);
  await t.ctx.bridgeDoing("gw", "m1", "正在思考");
  await t.ctx.bridged("gw", "m1", md("第一段"), true);
  // 一张装满 MAX_CARD_BYTES (按 JSON 字符数, 每段最多 8000 字) 另起下一张
  const big = "长".repeat(7_900);
  for (let i = 0; i < 10; i++) await t.ctx.bridgeMore("gw", "m1", { op: "append", parts: md(`${i}${big}`) });
  const mid = { ins: c.ins(), del: c.del(), upd: c.upd() };
  const n = plugin ? (await replayTurns(t.core, PEER, G1)).length : t.roomMsgs().filter((e) => e.seq > ask.seq).length;
  assert.ok(n >= 2, `拆出 ${n} 张`);
  await t.ctx.bridgeEnd("gw", "m1");
  await new Promise((r) => setTimeout(r, 20));
  const cards = t.roomMsgs().filter((e) => e.seq > ask.seq && e.dedupeKey?.startsWith("bridge:"));
  assert.equal(cards.length, n);
  console.log(plugin ? "插件" : "core", "拆出", n, "张的回合:", JSON.stringify({ ins: c.ins(), del: c.del(), gone: c.gone(), upd: c.upd(), seqUpd: c.seq(), msgs: t.roomMsgs().filter((e) => e.seq > ask.seq).length }));
  assert.ok(cards.every((e) => cardOf(e)?.state === "done"));
  if (!plugin) return;
  assert.deepEqual(mid, { ins: 1, del: 0, upd: 0 }, "进行中只有首段那 1 行");
  assert.deepEqual({ ins: c.ins(), del: c.del(), upd: c.upd() }, { ins: n, del: 0, upd: 1 }, "落定: 第一张 UPDATE, 拆出的每张 INSERT 1");
}

test("回执并进卡后不来回 @: 收到它的桥接回合不再回执; 回执观测算已回执", async () => {
  const t = setup(memSql(), { plugin: true });
  const r = await fullTurn(t, { pm: true });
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

// #28146: 两端把只 @ 一个 Agent 的那条收进回合卡卡顶 (协议 chatConvs.asks), 服务端不藏: 接口照常返回它, CLI history 照常拉到
test("收进回合卡的那条仍在接口返回里: GET messages (since 与 before, slim) 都有它, 卡引用它", async () => {
  const t = setup(memSql(), { plugin: true });
  const r = await fullTurn(t);
  const path = `/api/v1/chats/${G1}/messages`;
  for (const q of ["?since=0&limit=50&slim=1", `?before=${Number.MAX_SAFE_INTEGER}&limit=50&slim=1`]) {
    const res = await call(t.core, CHAT_ROUTES, memberWho(PEER), "GET", path + q);
    assert.equal(res.status, 200, q);
    const got = res.body.messages as Envelope[];
    const ask = got.find((e) => e.seq === r.ask.seq);
    assert.ok(ask, `${q}: 起回合那条在`);
    assert.deepEqual(ask!.mentions, [ctxMention(r.hark)]);
    const card = got.find((e) => e.dedupeKey === `bridge:${r.ask.seq}`)!;
    assert.equal(card.reply?.seq, r.ask.seq, `${q}: 卡引用它`);
    const conv = chatConvs(got.map((e) => ({ seq: e.seq, ts: e.ts, mine: e.source.id === `user:${PEER}`, from: e.source.id, ...(e.mentions ? { mentions: e.mentions } : {}), ...(e.reply ? { replySeq: e.reply.seq } : {}), ...(cardOf(e) && (cardOf(e) as { face?: unknown }).face ? { turn: true } : {}) })), () => true);
    assert.equal(conv.asks.get(card.seq), r.ask.seq, `${q}: 两端会把它收进卡顶 (只 @ 一个)`);
  }
});

test("过期回合卡 (实例崩在落定前, 超过 24 小时): 醒来先把 VPS 最新版写回 ev 那一行 (seq 不变), 再删副本", async () => {
  const sql = memSql();
  const vps = fakePstore();
  const a = setup(sql, { plugin: true, store: vps });
  const hark = await a.grant();
  const ask = await a.say(hark, "@Hark 跑个长任务");
  await a.ctx.bridgeDoing("gw", "m1", "正在思考");
  await a.ctx.bridged("gw", "m1", md("第一段"), true);
  await a.ctx.bridgeMore("gw", "m1", { op: "append", parts: md("第二段") });
  const row = a.roomMsgs().find((e) => e.dedupeKey === `bridge:${ask.seq}`)!;
  assert.deepEqual(texts(cardOf(row)), ["第一段"], "改前: ev 只到首段, 第二段只在 VPS");
  for (const x of vps.live()) (x.value as { at: number }).at = 1;
  const b = setup(sql, { plugin: true, store: vps });
  const woke = await replayTurns(b.core, PEER, G1);
  assert.equal(woke.length, 0, "过期的不再当进行中拉回");
  assert.equal(vps.live().length, 0, "VPS 副本删了");
  const back = b.roomMsgs().filter((e) => e.dedupeKey === `bridge:${ask.seq}`);
  assert.deepEqual(back.map((e) => e.seq), [row.seq], "还是那一行, seq 不变");
  assert.deepEqual([cardOf(back[0])?.state, texts(cardOf(back[0]))], ["error", ["第一段", "第二段"]], "最新版写回 ev 不丢段; 过期还写着工作中的没人会再落定, 按掉线落定写回 (#2403)");
});

test("过期回合卡写回 ev 失败: 副本留着下次再试, 不删", async () => {
  const sql = memSql();
  const vps = fakePstore();
  const a = setup(sql, { plugin: true, store: vps });
  const hark = await a.grant();
  await a.say(hark, "@Hark 跑个长任务");
  await a.ctx.bridgeDoing("gw", "m1", "正在思考");
  await a.ctx.bridged("gw", "m1", md("第一段"), true);
  for (const x of vps.live()) (x.value as { at: number }).at = 1;
  const b = setup(sql, { plugin: true, store: vps });
  Object.assign(b.core.store, { rewriteGoing: async () => { throw new Error("库忙"); }, settleInPlace: async () => { throw new Error("库忙"); } });
  await replayTurns(b.core, PEER, G1);
  assert.equal(vps.live().length, 1, "写不回去就不删副本");
});
