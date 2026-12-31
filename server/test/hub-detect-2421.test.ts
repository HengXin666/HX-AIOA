import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_SOURCE_TYPE, HUB_LIMITS, HUB_LIMITS_REPORT, hubShadow, type CtxIdleRound, type CtxIdleScan, type HubHit, type HubMsg, type HubSnapshot, type HubThread } from "@hx-aioa/protocol";
import { escalateCore, levelOf, shadowCore } from "../src/ctx/escalate";
import { hubDetect, questionPrint } from "../src/ctx/hub-detect";
import { HUB_HOP_KEY, hopNote, hopTake } from "../src/ctx/hub-hop";
import { firesCore } from "../src/ctx/service";
import { IDLE_LOG_KEY, hubScan, idleRound } from "../src/ctx/idle-run";

// #2421 Hub 检测器与升级链: 合成场景五种各命中一次; 阈值报告出来前只记不升级; hop 超限不再静默丢
const NOW = 100 * 3_600_000;
const A = "ctx:a";
const B = "ctx:b";
let seq = 0;
const msg = (kind: HubMsg["kind"], from: string, over: Partial<HubMsg> = {}): HubMsg => ({ seq: ++seq, kind, from, at: NOW - 60_000, ...over });
const thread = (id: string, msgs: HubMsg[], over: Partial<HubThread> = {}): HubThread => ({ id, topic: 7, room: "r1", from: A, to: B, round: msgs.length, msgs, ...over });
const snap = (over: Partial<HubSnapshot>): HubSnapshot => ({ threads: [], ledgers: [], blocked: [], ...over });
const kinds = (hits: HubHit[]) => hits.map((h) => h.kind).sort();

test("阈值常量在 L0 报告前为空, 处于影子期", () => {
  assert.deepEqual(HUB_LIMITS, {});
  assert.equal(HUB_LIMITS_REPORT, null);
  assert.equal(hubShadow(), true);
});

test("乒乓: 两 Agent 就同一问题来回 (换了标点空格也是同一问题)", () => {
  assert.equal(questionPrint("接口要不要分页?"), questionPrint(" 接口要不要分页 ？"));
  const t = thread("t1", [msg("question", A, { text: "接口要不要分页?" }), msg("answer", B, { text: "看情况" }), msg("question", A, { text: "接口要不要 分页" }), msg("answer", B, { text: "看情况" })]);
  const hits = hubDetect(snap({ threads: [t] }), NOW);
  assert.deepEqual(kinds(hits), ["pingpong"]);
  assert.equal(hits[0]!.key, "pingpong:t1");
  assert.equal(hits[0]!.measure, 2);
});

test("乒乓: 连续几轮进展账本没变; 账本变了不算", () => {
  const ms = [msg("progress", B), msg("progress", B), msg("answer", B)];
  const still = Object.fromEntries(ms.map((m) => [m.seq, "doing|0|0"]));
  assert.deepEqual(kinds(hubDetect(snap({ threads: [thread("t2", ms)], sigs: { t2: still } }), NOW)), ["pingpong"]);
  const moving = Object.fromEntries(ms.map((m, i) => [m.seq, `doing|${i}|0`]));
  assert.deepEqual(hubDetect(snap({ threads: [thread("t2", ms)], sigs: { t2: moving } }), NOW), []);
});

test("等待环: A 等 B 且 B 等 A (一条线程的请求加本地 Agent 的 blocked{dep}), 只报一次", () => {
  const t = thread("t3", [msg("request", A)]);
  const hits = hubDetect(snap({ threads: [t], blocked: [{ who: B, on: A, topic: 7 }], ledgers: [{ topic: 7, room: "r1", sig: "" }] }), NOW);
  assert.deepEqual(kinds(hits), ["wait_cycle"]);
  assert.deepEqual([...hits[0]!.parties].sort(), [A, B]);
  const answered = thread("t3", [msg("request", A), msg("ack", B)]);
  assert.deepEqual(hubDetect(snap({ threads: [answered], blocked: [{ who: B, on: A }] }), NOW), [], "B 回了就没有 A 等 B 这条边");
});

test("超轮数: 线程轮数超上限; 上限没定 (影子期) 时不判", () => {
  const t = thread("t4", [msg("progress", B), msg("progress", B, { text: "x" })], { round: 9 });
  assert.deepEqual(hubDetect(snap({ threads: [t] }), NOW, { rounds: 8 }).map((h) => h.kind), ["over_rounds"]);
  assert.deepEqual(hubDetect(snap({ threads: [t] }), NOW).filter((h) => h.kind === "over_rounds"), []);
});

test("超 reply_by: 过了最晚回复时间没回; 回了或没到点不算", () => {
  const late = thread("t5", [msg("question", A, { text: "q", reply_by: NOW - 1 })]);
  assert.deepEqual(kinds(hubDetect(snap({ threads: [late] }), NOW)), ["reply_late"]);
  assert.deepEqual(hubDetect(snap({ threads: [thread("t6", [msg("question", A, { text: "q2", reply_by: NOW + 1 })])] }), NOW), []);
  assert.deepEqual(hubDetect(snap({ threads: [thread("t7", [msg("question", A, { text: "q3", reply_by: NOW - 1 }), msg("answer", B, { text: "a" })])] }), NOW), []);
});

test("租约过期: 负责人租约到期没续", () => {
  const hits = hubDetect(snap({ ledgers: [{ topic: 9, room: "r1", sig: "", owner: { id: A, lease: NOW - 1, parent: "ctx:pm" } }, { topic: 10, room: "r1", sig: "", owner: { id: B, lease: NOW + 1 } }] }), NOW);
  assert.deepEqual(hits.map((h) => [h.kind, h.topic]), [["lease_expired", 9]]);
});

test("影子期 hub.shadow 只记不放行; 升级到第二级要第一级送出后过了时限, 时限没定停在第一级", async () => {
  const hit = hubDetect(snap({ ledgers: [{ topic: 9, room: "r1", sig: "", owner: { id: A, lease: NOW - 1 } }] }), NOW)[0]!;
  const r = await shadowCore()({ uid: "u", hits: [hit] });
  assert.deepEqual([r.pass, r.shadow.map((s) => [s.key, s.level])], [[], [["lease_expired:9", 1]]]);
  assert.deepEqual((await shadowCore("docs/research/entries/x.md")({ uid: "u", hits: [hit] })).pass, [hit]);
  assert.equal(levelOf(NOW - 10, NOW), 1);
  assert.equal(levelOf(NOW - 10, NOW, { escalateAfter: 5 }), 2);
  assert.equal(levelOf(undefined, NOW, { escalateAfter: 5 }), 1);
});

test("升级正文: 第一级发总调度, 第二级给主人不 @ 调度方, 带双方立场与 2 到 3 个推荐选项", async () => {
  const t = thread("t8", [msg("question", A, { text: "用 A 方案?" }), msg("answer", B, { text: "B 方案更省" }), msg("result", A, { text: "已按 A 方案出 PR" })]);
  const s = snap({ threads: [t] });
  const hit: HubHit = { kind: "pingpong", key: "pingpong:t8", room: "r1", topic: 7, thread: "t8", parties: [A, B], evidence: "来回" };
  const one = await escalateCore()({ uid: "u", hit, level: 1, snap: s, dispatchers: ["ctx:pm"] });
  assert.deepEqual(one.to, ["ctx:pm"]);
  assert.deepEqual(one.stances, [{ who: A, text: "已按 A 方案出 PR" }, { who: B, text: "B 方案更省" }]);
  assert.ok(one.options.length >= 2 && one.options.length <= 3, JSON.stringify(one.options));
  const two = await escalateCore()({ uid: "u", hit, level: 2, snap: s, dispatchers: ["ctx:pm"] });
  assert.deepEqual(two.to, []);
  assert.match(two.text, /需要你看/);
});

function harness(aspects: Record<string, (input: never, next: (x: unknown) => unknown) => unknown> = {}) {
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => kv.delete(k) } as never;
  let n = 100;
  const sent: { to: string[]; text: string }[] = [];
  const core = {
    config: { storage },
    users: { ownerId: () => "u_owner", get: () => ({ name: "Heng_Xin" }) },
    ctx: { store: { grant: (id: string) => (id === "pm" ? { name: "NeKo-PM" } : null), grants: () => [] } },
    pipeline: { fromInput: async (input: { mentions: string[]; text: string }) => (sent.push({ to: input.mentions, text: input.text }), { seq: ++n }) },
    l2a: { aspects: (p: string) => (aspects[p] ? [{ plugin: "t", run: aspects[p] }] : []) },
  } as never;
  return { core, storage, kv, sent };
}

const cycleSnap = (x: { snap: HubSnapshot }) => ({ ...x, snap: { ...x.snap, threads: [thread("t9", [msg("request", A)])], blocked: [{ who: B, on: A }] } });

test("hub.detect 可由插件补快照; 影子期命中进送达簿, 不发任何提醒", async () => {
  const h = harness({ "hub.detect": (x: never, next) => next(cycleSnap(x)) });
  const out = await hubScan(h.core, "u_owner", NOW, () => ["ctx:pm"]);
  assert.deepEqual([out.items, out.shadow.map((s) => s.kind)], [[], ["wait_cycle"]]);
  const scan: CtxIdleScan = { idleAll: false, items: [], shadow: out.shadow };
  const r = await idleRound({ ...(h.core as object), l2a: { aspects: (p: string) => (p === "ctx.idle.scan" ? [{ plugin: "t", run: async () => scan }] : []) } } as never, h.storage, NOW);
  assert.deepEqual([r.sent, h.sent], [[], []]);
  assert.deepEqual((h.kv.get(IDLE_LOG_KEY) as CtxIdleRound[])[0]!.shadow!.map((s) => [s.kind, s.level]), [["wait_cycle", 1]]);
});

test("放行后 (插件在 hub.shadow 放行): 第一级卡点 @ 总调度, 与无人干活同一份去重键 <种类>:<线程>", async () => {
  const h = harness({ "hub.detect": (x: never, next) => next(cycleSnap(x)), "hub.shadow": (x: { hits: HubHit[] }) => ({ shadow: [], pass: x.hits }) });
  const out = await hubScan(h.core, "u_owner", NOW, () => ["ctx:pm"]);
  assert.deepEqual(out.items.map((i) => [i.kind, i.to, i.hub?.level]), [["wait_cycle", ["ctx:pm"], 1]]);
  assert.match(out.items[0]!.key, /^wait_cycle:/);
});

test("hop 超限: 不触发但记下, 下一轮对账取走判成 over_rounds; 同一条只记一次, 取完清空", async () => {
  const h = harness();
  const ev = { seq: 42, topic: 7, ts: NOW, hop: 9, source: { id: "ctx:a", name: "A", type: CTX_SOURCE_TYPE }, channel: "r1" } as never;
  const hop = (await import("../src/bots")).hopOf(ev);
  assert.ok(hop > (await import("../src/ctx/constants")).CTX_HOP_MAX, `合成消息的接力层数 ${hop}`);
  assert.equal(hopNote(h.core, ev, "ctx:b"), false);
  assert.equal(hopNote(h.core, ev, "ctx:c"), false);
  const notes = await hopTake(h.storage);
  assert.deepEqual(notes.map((n) => [n.seq, n.to]), [[42, "ctx:b"]]);
  assert.equal(h.kv.has(HUB_HOP_KEY), false);
  const hits = hubDetect(snap({ hops: notes }), NOW);
  assert.deepEqual(hits.map((x) => [x.kind, x.key]), [["over_rounds", "over_rounds:hop:7"]]);
});

test("firesCore: 接力超限的 @ 照旧不触发, 但不再无痕, 记成下一轮的 over_rounds 卡点", async () => {
  const h = harness();
  const grant = { id: "b", uid: "u_owner", perms: ["read", "send", "listen"], triggers: ["mention"] };
  const ev = { seq: 77, ts: NOW, hop: 9, mentions: ["ctx:b"], source: { id: "ctx:a", name: "A", type: CTX_SOURCE_TYPE }, channel: "r2" } as never;
  assert.equal(firesCore({ core: h.core, grant } as never, ev), false);
  const notes = await hopTake(h.storage);
  assert.deepEqual(notes.map((n) => [n.room, n.seq, n.from, n.to, n.hop]), [["r2", 77, "ctx:a", "ctx:b", 9]]);
  assert.deepEqual(hubDetect(snap({ hops: notes }), NOW).map((x) => x.key), ["over_rounds:hop:r2#77"]);
});
