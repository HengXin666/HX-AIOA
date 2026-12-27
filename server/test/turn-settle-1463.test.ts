import assert from "node:assert/strict";
import { test } from "node:test";
import { evCursor, type Envelope, type EventInput, type RouteInfo } from "@hx-aioa/protocol";
import { Pipeline } from "../src/pipeline";
import { EventStore } from "../src/store";
import { mergeCursor } from "../src/store-rev";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// #1463: 回合卡落定原地写 (seq 不变, 记 rev), 补拉按 evCursor = max(seq, rev); 撤回 / 清群后落定不复活
const T0 = 1_800_000_000_000;
const ROUTE: RouteInfo = { action: "push", channels: ["ws"], reason: "外接回帖" };
const SOURCE = { id: "ctx:g1", name: "A", type: "agent" };
const ROOM = "r1";

function setup(sql = memSql()) {
  const store = new EventStore(sql, (fn) => fn());
  const w = meterWrites(sql);
  const frames: Envelope[] = [];
  const sockets = { deliverEv: (e: Envelope) => void frames.push(e), ownerHides: () => false };
  const p = new Pipeline({} as never, {} as never, store, { rules: async () => [] } as never, {} as never, sockets as never, { set: async () => undefined } as never);
  const card = (state: "going" | "done", text: string, opt: { settle?: boolean; topic?: number } = {}) => {
    const input: EventInput = { kind: "event", channel: ROOM, dedupeKey: "bridge:1", data: { title: text, severity: "normal", card: { state, parts: [{ type: "text", text }] } } as never, ...(opt.topic ? { topic: opt.topic } : {}) };
    return p.fromInput(input, { source: SOURCE }, ROUTE, { settle: !!opt.settle });
  };
  const say = (text: string, reply?: Envelope) => p.fromInput({ kind: "event", channel: ROOM, data: { title: text, severity: "normal" }, ...(reply ? { reply: { seq: reply.seq, id: reply.id, src: "A", text: "" } } : {}) } as EventInput, { source: { id: "user:u", name: "u", type: "user" } }, ROUTE);
  return { sql, store, w, frames, card, say };
}

const titleOf = (ev: Envelope | null | undefined) => (ev?.data as { title?: string } | undefined)?.title;
const stateOf = (ev: Envelope | null | undefined) => (ev?.data as { card?: { state?: string } } | undefined)?.card?.state;

for (const topic of [undefined, 7]) {
  test(`落定写行精确数 (${topic ? "议题" : "群流"}): 改前 put 删插 {ev: 2, ev_moved: 1}, 改后原地 {ev: 1} (#22729 不再手抬序列)`, async () => {
    const a = setup();
    await a.card("going", "x", { topic });
    await a.say("中间一条");
    a.w.reset();
    const old = await a.card("done", "final", { topic });
    assert.deepEqual(a.w.by, { ev: 2, ev_moved: 1 }, "改前: DELETE 1 + INSERT 1, 旧号指向 1 (#29530) (按表数, 不含索引与序号表)");
    assert.ok(old.seq > 2, "改前换新 seq");

    const b = setup();
    const opened = await b.card("going", "x", { topic });
    await b.say("中间一条");
    b.w.reset();
    const done = await b.card("done", "final", { settle: true, topic });
    assert.deepEqual(b.w.by, { ev: 1 }, "改后: UPDATE ev 1; 序列不手抬 (#22729), 下一次插入显式取号");
    assert.equal(done.seq, opened.seq, "seq 不变");
    assert.equal(done.rev, 3, "rev 是序列的下一个号");
    assert.equal(b.store.since(0, 10).length, 2, "不多出一行");
  });
}

test("落定留在开张位置: seq 序不变, 行的 ts 列留开张时间, 实时帧就是库里那一版", async () => {
  const t = setup();
  const opened = await t.card("going", "x");
  const mid = await t.say("中间一条");
  const done = await t.card("done", "final", { settle: true });
  const all = t.store.inChannel(ROOM, 0, 10);
  assert.deepEqual(all.map((e) => e.id), [opened.id, mid.id], "按 seq 排, 卡在中间那条之前");
  assert.equal(t.sql.exec<{ ts: number }>("SELECT ts FROM ev WHERE id = ?", opened.id).one().ts, opened.ts, "列 ts 不动");
  const frame = t.frames.at(-1)!;
  assert.deepEqual(frame, done, "落定帧 = 原地写后那一版");
  assert.equal(titleOf(t.store.bySeq(opened.seq)), "final");
});

test("引用进行中的卡: 落定后按 seq 仍取得到 (改前那行被删, 引用断)", async () => {
  const t = setup();
  const opened = await t.card("going", "x");
  const q = await t.say("引用它", opened);
  await t.card("done", "final", { settle: true });
  const ref = t.store.bySeq(q.reply!.seq);
  assert.equal(ref?.id, opened.id);
  assert.equal(stateOf(ref), "done");
});

test("撤回后落定: 0 行写, 不复活", async () => {
  const t = setup();
  const opened = await t.card("going", "x");
  t.store.put({ ...opened, data: { title: "消息已撤回", severity: "normal" }, deleted: { mode: "recall", at: T0, seq: opened.seq } } as Envelope);
  const n = t.store.since(0, 10).length;
  t.w.reset();
  const r = await t.card("done", "final", { settle: true });
  assert.equal(r.seq, 0, "没落库");
  assert.equal(t.w.total(), 0, "一行不写");
  assert.equal(t.store.since(0, 10).length, n);
  assert.ok(t.store.since(0, 10).every((e) => e.deleted), "只有墓碑");
});

test("清群后落定: 0 行写, 不以新 seq 插回", async () => {
  const t = setup();
  await t.card("going", "x");
  await t.card("going", "y");
  t.store.clearGroup(ROOM, t.store.head() + 1);
  t.w.reset();
  const r = await t.card("done", "final", { settle: true });
  assert.equal(r.seq, 0, "没落库");
  assert.equal(t.w.total(), 0, "一行不写");
  assert.equal(t.store.inChannel(ROOM, 0, 10).length, 0);
});

test("新实例 (模拟回收) 落定: 原地写库里那行", async () => {
  const sql = memSql();
  const a = setup(sql);
  const opened = await a.card("going", "x");
  await a.card("going", "x2");
  const b = setup(sql);
  const done = await b.card("done", "final", { settle: true });
  assert.equal(done.seq, opened.seq);
  assert.equal(titleOf(b.store.get(opened.id)), "final");
});

test("补拉: 游标越过开张 seq 也拿得到落定版, 游标推进到 rev, 再拉不重复; head 含 rev", async () => {
  const t = setup();
  const opened = await t.card("going", "x");
  const mid = await t.say("中间一条");
  const cursor = mid.seq;
  const done = await t.card("done", "final", { settle: true });
  const got = t.store.since(cursor, 50);
  assert.deepEqual(got.map((e) => e.id), [opened.id]);
  assert.equal(stateOf(got[0]), "done");
  assert.equal(evCursor(got[0]!), done.rev);
  assert.equal(t.store.head(), done.rev, "head 不小于 rev");
  assert.deepEqual(t.store.since(evCursor(got[0]!), 50), [], "游标推进后不再重复");
  assert.deepEqual(t.store.inChannelSince(ROOM, cursor, 50).map((e) => e.id), [opened.id], "按群同理");
  assert.deepEqual(t.store.sinceIn([ROOM], cursor, 50).map((e) => e.id), [opened.id]);
  assert.deepEqual(t.store.inChannel(ROOM, cursor, 50), [], "inChannel 仍是纯 seq 区间");
  const later = await t.say("后来一条");
  assert.ok(later.seq > done.rev!, "之后的新消息 seq 大于 rev, 游标不撞号");
});

test("合页截断: 一路取满时游标超过它末项的先不给, 不漏", () => {
  const mk = (seq: number, rev?: number) => ({ id: `e${seq}`, seq, ...(rev ? { rev } : {}) }) as Envelope;
  const main = [mk(11), mk(12, 30), mk(13)];
  const rev = { rows: [mk(5, 14), mk(6, 15)], full: false };
  assert.deepEqual(mergeCursor(main, rev, 3).map((e) => e.seq), [11, 13], "main 满: 游标大于 13 的截掉, 下一页再给");
  assert.deepEqual(mergeCursor(main, { rows: rev.rows, full: false }, 10).map((e) => e.seq), [11, 13, 5, 6, 12]);
  assert.deepEqual(mergeCursor([mk(11)], { rows: [mk(5, 14), mk(6, 15)], full: true }, 2).map((e) => e.seq), [11, 5]);
});

test("#22729 不手抬序列: 落定后的新消息 seq 比 rev 大; 换实例 (内存丢了) 照样; 连着落定几张 rev 递增不撞号", async () => {
  const t = setup();
  const a = await t.card("going", "a");
  await t.say("中间");
  const done = await t.card("done", "a1", { settle: true });
  assert.ok(done.rev! > a.seq);
  assert.equal(t.sql.exec<{ seq: number }>("SELECT seq FROM sqlite_sequence WHERE name = 'ev'").one().seq, done.rev! - 1, "序列没被手抬");
  const next = await t.say("落定后第一条");
  assert.ok(next.seq > done.rev!, "新消息排在落定之后");
  assert.ok(evCursor(next) > evCursor(done));
  // 落定后立刻换实例 (rev 还没被序列盖住), 新实例的第一条照样排在后面
  const b2 = await t.card("going", "b");
  const d2 = await t.card("done", "b1", { settle: true });
  const u = setup(t.sql);
  const after = await u.say("换实例后第一条");
  assert.ok(after.seq > d2.rev!, `冷实例 seq ${after.seq} > rev ${d2.rev}`);
  assert.ok(b2.seq < d2.rev!);
  // 同一实例连着落定两张, 中间不插入: rev 各不相同且都小于之后的新消息
  const c1 = await u.card("going", "c");
  const s1 = await u.card("done", "c1", { settle: true });
  const c2 = await u.say("另一条");
  void c1, void c2;
  const x = await u.store.since(0, 100);
  const cursors = x.map(evCursor);
  assert.equal(new Set(cursors).size, cursors.length, "游标不撞号");
  assert.ok(Math.max(...cursors) >= s1.rev!);
});
