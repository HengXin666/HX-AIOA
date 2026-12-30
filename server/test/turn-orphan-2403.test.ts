import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_SOURCE_TYPE, TURN_OFFLINE_LABEL, TURN_OFFLINE_MS, TURN_OFFLINE_NOTE, ctxMention, ctxSourceId, turnApply, type CtxGrantTarget, type Envelope, type EventInput, type MsgCard, type MsgCardPart, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { LiveTurns, NS_TURNS, TURN_LIVE_ASPECTS } from "../src/cloud-agent/turn-live";
import { holdNudge } from "../src/ctx/nudge";
import { CtxService } from "../src/ctx/service";
import { replayTurns } from "../src/ctx/turn-store";
import { ApiFail } from "../src/http";
import { SenderStore } from "../src/senders";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";

// #2403 兜底收口: 回合卡只在落定那一步 settle, 错过就永远写着工作中 (群 100008 4B-Mmai 7 张卡 12-30 00:28-10:15 开张到 21:38 还在回放);
// 改后: 回放 (GET turns, 连上) 时安静过 31 分钟且没有开着的转发与盯梢的卡按掉线落定 (error + 掉线那句, 不是已完成); 拦下的催促不再把已落定的卡翻回工作中, 擦肩落定的补落定并放催促
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const md = (text: string): MsgCardPart[] => [{ type: "markdown", text }];
const cardOf = (ev: Envelope | undefined) => (ev?.kind === "event" ? ev.data.card : undefined);
const tick = () => new Promise((r) => setTimeout(r, 30));

type Rec = { key: string; value: unknown; rev: number };
/** 假的 hxoad pstore (契约同 server/src/hxoa/push.ts pstoreCall): 键按 ␟ 分段, seg 空段通配; down 时同 store.vps.call 的 core 回 503。 */
function fakePstore() {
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

// 一个 DO 实例 (同 turn-offload.test.ts): 插件把进行中的卡放假 pstore; watched 是盯梢行的 id (gateway:mid)
function setup(sql: SqlStorage, store = fakePstore(), watched: string[] = []) {
  const t = chatCore([ISSUER, PEER], sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const sent: string[] = [];
  const gateway = { plugin: "test", run: async (x: { text: string; projectId?: string }) => (sent.push(x.text), { accountId: "acc", projectId: x.projectId ?? "p1", messageId: `m${sent.length}` }) };
  const hub = { turns: new LiveTurns(), bridges: { list: () => watched.map((id) => ({ id })), remove: (id: string) => (watched.includes(id) ? (watched.splice(watched.indexOf(id), 1), true) : false) } };
  const pctx = { core: () => t.core } as never;
  const bind = (p: string) => {
    const adv = (TURN_LIVE_ASPECTS as Record<string, (s: unknown, jp: unknown, next: unknown, c: unknown) => unknown>)[p];
    return adv ? [{ plugin: "hengxin666.cloud-agent", run: (input: unknown, next: unknown, jp: object) => adv(hub, { point: p, input, ...jp }, next, pctx) }] : [];
  };
  const aspects = (p: string) => (p === "agent.session.send" ? [gateway] : p === "store.vps.call" ? [store.aspect] : bind(p));
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects } });
  Object.assign(t.core.presence, { touch: () => undefined, snapshot: () => undefined, sent: () => undefined, typed: () => undefined, polled: () => undefined });
  Object.assign(t.core.pipeline, { senders: new SenderStore(t.sql) });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const grant = async (name = "Mmai", target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: target ? "cloud-user" : "local", name, ...(target ? { product: "hark" } : {}), scope: target ? { kind: "room", channel: G1 } : { kind: "workspace", id: WS }, perms: target ? ["read"] : ["read", "send", "listen"], mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  const say = async (id: string, text: string, from?: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] }, from ? { hop: 1 } : {});
    const src = from ? { source: { id: ctxMention(from), name: "PM", type: CTX_SOURCE_TYPE } } : { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER };
    const ev = await t.core.pipeline.fromInput(input, src as never, ROUTE_ROOM);
    await tick();
    return ev as Envelope;
  };
  const card = async (gid: string, seq: number) => (await t.core.store.byDedupe(`${ctxSourceId(gid)}|bridge:${seq}`)) ?? undefined;
  return { ...t, ctx, hub, store, grant, say, card, sent };
}

/** 把时钟拨到 ms 之后跑 fn (回放判安静按 Date.now)。 */
async function later<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const real = Date.now;
  const at = real() + ms;
  Date.now = () => at;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

test("落定那一步错过 (回合已结束, 卡还写着工作中): 安静 31 分钟内照旧回放, 过了回放时按掉线落定, 不写已完成, 后端副本删掉", async () => {
  const t = setup(memSql());
  const mmai = await t.grant("Mmai", TARGET);
  const ask = await t.say(mmai, "@Mmai 看一下探针图");
  await t.ctx.bridged("gw", "m1", md("https://github.com/HengXin666/HX-AIOA/issues/2316#issuecomment-1"), true);
  // 线上那 7 张: 转发记录已落定, 定稿那一步没落到卡上 (首段之后卡再没变过)
  t.ctx.store.bridgeEnd(t.ctx.store.bridgeByMid("gw", "m1")!);
  assert.equal(cardOf(await t.card(mmai, ask.seq))?.state, "going", "改前的样子: 卡一直工作中");
  assert.equal((await replayTurns(t.core, PEER, G1)).length, 1, "还没安静到掉线时限: 照旧回放, 不收");
  const got = await later(TURN_OFFLINE_MS + 60_000, () => replayTurns(t.core, PEER, G1));
  assert.equal(got.length, 0, "过了掉线时限: 不再当进行中回放");
  const c = cardOf(await t.card(mmai, ask.seq))!;
  assert.equal(c.state, "error", "落成出错一类, 不是已完成");
  assert.equal(c.face?.state.label, TURN_OFFLINE_LABEL, "卡头写掉线");
  assert.ok(c.face?.end, "有落定时间");
  const last = c.parts.at(-1)!;
  assert.equal(last.type === "note" && last.text, TURN_OFFLINE_NOTE);
  assert.equal(t.store.live().length, 0, "VPS 副本删了");
  assert.equal((await later(TURN_OFFLINE_MS + 120_000, () => replayTurns(t.core, PEER, G1))).length, 0, "再回放也不会再收一次");
});

test("只拦下催促的卡 (35211 / 35226 形态) 同样收口; 还开着且在盯梢的回合不收, 盯梢丢了的才收", async () => {
  const watched: string[] = [];
  const t = setup(memSql(), fakePstore(), watched);
  const mmai = await t.grant("Mmai", TARGET);
  const ask = await t.say(mmai, "@Mmai 继续做");
  await t.ctx.bridged("gw", "m1", md("在做"), true);
  watched.push("gw:m1");
  assert.equal((await later(TURN_OFFLINE_MS + 60_000, () => replayTurns(t.core, PEER, G1))).length, 1, "回合开着 (工作状态窗口里还有它): 不收");
  const b = t.ctx.store.bridgeByMid("gw", "m1")!;
  const heard = (ago: number) => t.ctx.store.bm.fact(b, { probe: { at: Date.now() - ago, ok: true, running: true }, beat: Date.now() - ago });
  assert.equal((await later(2 * 3_600_000, async () => (heard(10 * 60_000), replayTurns(t.core, PEER, G1)))).length, 1, "安静 2 小时, 盯梢 10 分钟前还问到网关说在跑: 不收");
  watched.length = 0;
  assert.equal((await later(2 * 3_600_000, () => replayTurns(t.core, PEER, G1))).length, 0, "盯梢丢了, 没人再会落定: 按掉线收");
  assert.equal(cardOf(await t.card(mmai, ask.seq))?.face?.state.label, TURN_OFFLINE_LABEL);
});

test("还有盯梢行却一小时没心跳 (#2403 二: 回收后照开着的转发推出的冷行, 闹钟丢了或别名会话随网关重启没了): 收成掉线, 转发行关掉, 盯梢行撤掉", async () => {
  const watched: string[] = [];
  const t = setup(memSql(), fakePstore(), watched);
  const mmai = await t.grant("Mmai", { ...TARGET, projectId: "loai_new_6414d739b01459a1" });
  const ask = await t.say(mmai, "@Mmai 修 PR 的 CI");
  await t.ctx.bridged("gw", "m1", md("这件上轮已开了 PR, 正在修"), true);
  watched.push("gw:m1");
  assert.equal(t.ctx.store.bridgeByMid("gw", "m1")?.state, "watching");
  // 改前: 有盯梢行就一直不收 (4 张卡 12 小时)
  assert.equal((await later(50 * 60_000, () => replayTurns(t.core, PEER, G1))).length, 1, "安静 50 分钟 (没满一小时): 照旧回放");
  const got = await later(12 * 3_600_000, () => replayTurns(t.core, PEER, G1));
  assert.equal(got.length, 0, "12 小时没心跳: 不再当进行中回放");
  const c = cardOf(await t.card(mmai, ask.seq))!;
  assert.deepEqual([c.state, c.face?.state.label], ["error", TURN_OFFLINE_LABEL], "收成掉线, 不是已完成");
  assert.equal(t.ctx.store.bridgeByMid("gw", "m1")?.state, "replied", "转发行关掉 (同盯梢停了), 不再算这个令牌在忙");
  assert.deepEqual(watched, [], "盯梢行撤掉, 不再为它醒, 也不会再落定一次");
  assert.equal(t.store.live().length, 0, "VPS 副本删了");
});

test("令牌在忙别的回合 (调度员一直有新回合开着) 不挡旧卡: 旧卡那一回合一小时没心跳照收; 新回合的转发行不动", async () => {
  const watched: string[] = [];
  const t = setup(memSql(), fakePstore(), watched);
  const mmai = await t.grant("Mmai", TARGET);
  const ask = await t.say(mmai, "@Mmai 第一件");
  await t.ctx.bridged("gw", "m1", md("第一件做着"), true);
  watched.push("gw:m1");
  const got = await later(3 * 3_600_000, async () => {
    // 3 小时后它在做新的一件 (另一回合, 刚转发, 在工作状态窗口里)
    t.ctx.store.bridgeEnd(t.ctx.store.bridgeByMid("gw", "m1")!);
    t.ctx.store.bridge({ ...t.ctx.store.bridgeByMid("gw", "m1")!, seq: ask.seq + 100, mid: "m9", turn: "", state: "forwarded", at: Date.now(), done: 0 });
    return replayTurns(t.core, PEER, G1);
  });
  assert.equal(got.length, 0, "旧卡收了");
  assert.equal(cardOf(await t.card(mmai, ask.seq))?.face?.state.label, TURN_OFFLINE_LABEL);
  assert.equal(t.ctx.store.bridgeByMid("gw", "m9")?.state, "forwarded", "新回合不动");
});

test("拦下的催促不把已落定的卡翻回工作中; 判在忙后回合才落定 (擦肩) 时补放这句", async () => {
  const t = setup(memSql());
  const hark = await t.grant("Hark", TARGET);
  const pm = await t.grant("PM");
  const ask = await t.say(hark, "@Hark 做看板", pm);
  await t.ctx.bridged("gw", "m1", md("好的"), true);
  await t.ctx.bridgeEnd("gw", "m1");
  await tick();
  assert.equal(cardOf(await t.card(hark, ask.seq))?.state, "done");
  assert.equal(t.sent.length, 1);
  // 判在忙那一刻回合还开着, 插进卡时它已落定 (35588: 10:16:28 那句插在落定之后, 卡翻回工作中再没人收)
  const input = messageInput({ text: "@Hark 另外按钮改成红色" }) as EventInput;
  Object.assign(input, { channel: G1, hop: 1 });
  const nag = (await t.core.pipeline.fromInput(input, { source: { id: ctxMention(pm), name: "PM", type: CTX_SOURCE_TYPE } } as never, ROUTE_ROOM)) as Envelope;
  await holdNudge(t.core, t.ctx.store.grant(hark)!, G1, nag.seq, { anchor: ask.seq, seq: ask.seq, facts: { from: { id: ctxMention(pm), name: "PM", receipt: false } } } as never, "");
  await tick();
  const c = cardOf(await t.card(hark, ask.seq))!;
  assert.equal(c.state, "done", "卡还是已完成, 不回到工作中");
  assert.ok(c.parts.some((p) => p.type === "note" && p.ins === nag.seq), "催促照样记在时间线上");
  assert.equal(t.sent.length, 2, "落定时放催促那一步没看到它: 补放一次");
  assert.match(t.sent[1]!, /红色/);
});

test("协议: hold 的插入不改落定状态, 普通补充照旧回到进行中; 掉线落定卡头写掉线", () => {
  const head = { title: "t", who: "ctx:g", at: 1 };
  const done = turnApply(turnApply(null, { op: "append", parts: md("a") }, head, 2), { op: "settle", state: "done" }, head, 3);
  const held = turnApply(done, { op: "insert", seq: 9, by: "PM", text: "催促, 未转发: 快点", at: 4, hold: true }, head, 4);
  assert.equal(held.state, "done");
  assert.equal(held.face?.end, 3);
  const more = turnApply(done, { op: "insert", seq: 10, by: "PM", text: "补充", at: 5 }, head, 5);
  assert.equal(more.state, "going");
  const off: MsgCard = turnApply(turnApply(null, { op: "append", parts: md("a") }, head, 2), { op: "settle", state: "error", note: TURN_OFFLINE_NOTE }, head, 3);
  assert.deepEqual([off.state, off.face?.state.label], ["error", TURN_OFFLINE_LABEL]);
  const err = turnApply(turnApply(null, { op: "append", parts: md("a") }, head, 2), { op: "settle", state: "error", note: "网关没送到" }, head, 3);
  assert.equal(err.face?.state.label, "出错", "别的出错照旧写出错");
});
