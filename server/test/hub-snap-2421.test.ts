import assert from "node:assert/strict";
import { test } from "node:test";
import { HUB_LIMITS, ctxMention, type HubHit, type HubKind, type ThreadSaid } from "@hx-aioa/protocol";
import { hubDetect } from "../src/ctx/hub-detect";
import { hopNote } from "../src/ctx/hub-hop";
import { hubSnap, ledgerSig, sigsOf } from "../src/ctx/hub-snap";
import { hubScan } from "../src/ctx/idle-run";
import { handoffObsSchema } from "../src/ctx/handoff-store";
import { threadSchema } from "../src/ctx/thread-store";
import { OWNER_UID, ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #2421 补: hubScan 的快照接真数据 (L3 线程表, L2 议题账本与负责人租约, L4 令牌行 blocked{dep}), 五种检测在真快照形状上各命中; 影子期只记不发
const PACKET = { goal: "查清导出慢的原因", acceptance: ["给出根因"], done_so_far: "", constraints: [] };
const kinds = (hits: { kind: HubKind }[]) => [...new Set(hits.map((h) => h.kind))].sort();

async function world() {
  const t = setup();
  threadSchema(t.sql);
  handoffObsSchema(t.sql); // 线程每步落成 @ 对方的群消息, L0 交接观测照记 (#2420), 建表免日志噪声
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => kv.delete(k) };
  Object.assign(t.core, { l2a: { aspects: () => [] }, config: { ...(t.core as unknown as { config: object }).config, storage } });
  const a = await t.grant({ kind: "room", channel: G });
  const b = await t.grant({ kind: "room", channel: G });
  t.ctx.store.update({ ...t.ctx.store.grant(a.id)!, name: "甲" });
  t.ctx.store.update({ ...t.ctx.store.grant(b.id)!, name: "乙" });
  const topic = async (title: string) => topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title })).id;
  return { t, a, b, topic, A: ctxMention(a.id), B: ctxMention(b.id) };
}

type W = Awaited<ReturnType<typeof world>>;
const open = async (w: W, topic: number, extra: object = {}) => {
  const r = await w.a.req("POST", `/topics/${topic}/threads`, { to: w.b.id, mode: "consult", packet: { ...PACKET, ...extra } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body as ThreadSaid).thread.id;
};
const say = async (g: W["a"], id: string, body: object) => {
  const r = await g.req("POST", `/threads/${id}/msgs`, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
};

/** 一个群里摆出五种情形: 同一问题问两遍, 连着两条进展账本没变, 请求过了最晚回复时间, 请求方被对方的 blocked{dep} 反等, 负责人租约过期。 */
async function scene() {
  const w = await world();
  const work = await w.topic("导出慢");
  const t1 = await open(w, work);
  await say(w.b, t1, { kind: "ack", restate: "查导出慢的根因" });
  await say(w.a, t1, { kind: "question", text: "接口要不要分页?" });
  await say(w.b, t1, { kind: "answer", re: 3, text: "看情况" });
  await say(w.a, t1, { kind: "question", text: "接口要不要 分页" });
  const t2 = await open(w, work);
  await say(w.b, t2, { kind: "ack", restate: "收到" });
  await say(w.b, t2, { kind: "progress", text: "在查慢查询" });
  await say(w.b, t2, { kind: "progress", text: "还在查慢查询" });
  const soon = Date.now() + 1_000;
  const t3 = await open(w, work, { reply_by: soon });
  const st = await w.b.req("POST", "/status", { blocked: { reason: "dep", detail: "@甲" } });
  assert.equal(st.status, 200, JSON.stringify(st.body));
  const leased = await w.topic("对账单");
  const owner = { id: w.A, name: "甲", lease: soon, parent: "ctx:boss" };
  assert.equal((await w.t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${leased}`, { owner })).status, 200);
  const unleased = await w.topic("没设租约");
  assert.equal((await w.t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${unleased}`, { owner: { ...owner, lease: 0 } })).status, 200);
  return { ...w, work, leased, unleased, t1, t2, t3, later: soon + 60_000 };
}

test("真快照: 线程表, 议题账本, 令牌行 blocked{dep} 都进 hubSnap, 一方统一成 ctx:<令牌>", async () => {
  const s = await scene();
  const snap = hubSnap(s.t.core, OWNER_UID, s.later);
  assert.deepEqual(snap.threads.map((x) => x.id).sort(), [s.t1, s.t2, s.t3].sort());
  const t1 = snap.threads.find((x) => x.id === s.t1)!;
  assert.deepEqual([t1.room, t1.topic, t1.from, t1.to], [G, s.work, s.A, s.B]);
  assert.deepEqual(t1.msgs.map((m) => [m.kind, m.from]), [["request", s.A], ["ack", s.B], ["question", s.A], ["answer", s.B], ["question", s.A]]);
  assert.equal(snap.threads.find((x) => x.id === s.t3)!.msgs[0]!.reply_by !== undefined, true, "请求的最晚回复时间取交接包 reply_by");
  assert.deepEqual(snap.blocked, [{ who: s.B, on: s.A }], "blocked{dep} 的 detail 按令牌名认成 ctx:<令牌>");
  const byTopic = new Map(snap.ledgers.map((l) => [l.topic, l]));
  assert.deepEqual(byTopic.get(s.leased)!.owner, { id: s.A, lease: s.later - 60_000, parent: "ctx:boss" });
  assert.equal(byTopic.get(s.unleased)!.owner, undefined, "租约 0 是没设, 不进账本 owner, 不会被判过期");
  assert.ok(snap.sigs?.[s.t2], "议题没有真进展过, 线程消息都对着同一份账本");
});

test("五种检测在真快照上各命中: 乒乓, 等待环, 超 reply_by, 租约过期 (默认影子阈值), 超轮 (给了轮数上限时)", async () => {
  const s = await scene();
  const snap = hubSnap(s.t.core, OWNER_UID, s.later);
  const hits = hubDetect(snap, s.later);
  assert.deepEqual(HUB_LIMITS, {}, "阈值仍空 (影子期), 不拍数");
  assert.deepEqual(kinds(hits), ["lease_expired", "pingpong", "reply_late", "wait_cycle"]);
  const key = (k: HubKind) => hits.filter((h) => h.kind === k).map((h) => h.key).sort();
  assert.deepEqual(key("pingpong"), [`pingpong:${s.t1}`, `pingpong:${s.t2}`].sort(), "t1 同一问题问两遍; t2 连着两条进展账本没变");
  assert.deepEqual(key("reply_late"), [`reply_late:${s.t3}`]);
  assert.deepEqual(key("lease_expired"), [`lease_expired:${s.leased}`]);
  const ring = hits.find((h) => h.kind === "wait_cycle")!;
  assert.deepEqual([...ring.parties].sort(), [s.A, s.B].sort(), "线程里没回的请求 (甲等乙) 加本地上报的 blocked{dep} (乙等甲) 成环");
  const over = hubDetect(snap, s.later, { rounds: 1 }).filter((h) => h.kind === "over_rounds");
  assert.deepEqual(over.map((h) => h.key), [`over_rounds:${s.t1}`], "t1 甲在乙之后再开口算第 2 轮");
});

test("hubScan 接真快照: 影子期五种 (hop 超限算超轮) 都进 shadow, 不出卡点不发提醒", async () => {
  const s = await scene();
  const ev = { seq: 9001, topic: s.work, ts: s.later, hop: 9, source: { id: s.A, name: "甲", type: "ctx" }, channel: G } as never;
  hopNote(s.t.core, ev, s.B);
  const out = await hubScan(s.t.core, OWNER_UID, s.later, () => ["ctx:pm"]);
  assert.deepEqual(out.items, []);
  assert.deepEqual(kinds(out.shadow), ["lease_expired", "over_rounds", "pingpong", "reply_late", "wait_cycle"]);
  assert.ok(out.shadow.every((x) => x.level === 1));
  assert.ok(out.shadow.some((x) => x.key === `over_rounds:hop:${s.work}`));
});

test("结了的线程, 不在进行中议题上的线程不进快照; 取快照出错退回空快照不挡对账", async () => {
  const s = await scene();
  await say(s.b, s.t1, { kind: "answer", re: 5, text: "要分页" });
  await say(s.b, s.t1, { kind: "result", text: "已分页", evidence: [{ kind: "pr", ref: "#1" }] });
  await say(s.a, s.t1, { kind: "accept", re: 7 });
  assert.equal(hubSnap(s.t.core, OWNER_UID, s.later).threads.some((x) => x.id === s.t1), false, "已接受的线程结了");
  const broken = { ...(s.t.core as object), chats: { topics: { list: () => { throw new Error("坏了"); } } } } as never;
  const out = await hubScan(broken, OWNER_UID, s.later, () => []);
  assert.deepEqual(out, { items: [], shadow: [] });
});

test("账本 sig 与 topic.progress.mark 同一口径; 上次真进展之前的消息不给 sig (不误报账本没变)", () => {
  const base = { state: "doing" as const, acceptance: [{ id: "a", text: "x", passes: "unknown" as const }] };
  assert.equal(ledgerSig(base), ledgerSig({ ...base, acceptance: [{ id: "a", text: "改了措辞", passes: "unknown" }] }), "验收措辞变了不算账本变");
  assert.notEqual(ledgerSig(base), ledgerSig({ ...base, acceptance: [{ id: "a", text: "x", passes: "yes" }] }));
  const msgs = [10, 20, 30].map((at, i) => ({ seq: i + 1, kind: "progress" as const, from: "ctx:b", at }));
  assert.deepEqual(Object.keys(sigsOf(msgs, { ...base, lastProgressAt: 20 })), ["2", "3"]);
  const hits: HubHit[] = hubDetect({ threads: [{ id: "t", topic: 1, room: G, from: "ctx:a", to: "ctx:b", round: 1, msgs }], ledgers: [], blocked: [], sigs: { t: sigsOf(msgs, { ...base, lastProgressAt: 30 }) } }, 40);
  assert.deepEqual(hits, [], "只有最后一条在上次真进展之后, 数不出连续没变");
});
