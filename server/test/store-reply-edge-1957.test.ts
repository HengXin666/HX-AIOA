import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import type { RepliesEdge, ReplySnap } from "../src/store-reply-edge";
import { memSql } from "./sql";

// #1957: ctx thread / turn 的回复段 (某条之后 scan 行里回复它的) 跨冷唤醒存边缘, 冷实例只补读段之后新来的那截;
// 段里按旧号插行 (开张卡落定) 与删行 (覆盖写) 没满就跟着数, 不再整群丢。任意写入与冷唤醒之后与直接读库逐条相同
const GROUPS = ["g1", "g2"];

function fakeEdge(): RepliesEdge {
  const m = new Map<string, string>();
  return {
    gen: async () => (m.has("gen") ? (JSON.parse(m.get("gen")!) as { gen: string }).gen : null),
    setGen: async (gen) => void m.set("gen", JSON.stringify({ gen })),
    get: async (room) => (m.has(room) ? (JSON.parse(m.get(room)!) as ReplySnap) : null),
    put: async (room, s) => void m.set(room, JSON.stringify(s)),
    drop: async (room) => void m.delete(room),
  };
}

function world(edge: RepliesEdge | null) {
  const sql = memSql();
  let read = 0;
  const raw = sql.exec.bind(sql);
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      const cur = raw(q, ...b);
      if (/^\s*SELECT seq, body FROM ev/i.test(q)) read += cur.toArray().length;
      return cur;
    },
  });
  const w = {
    sql,
    store: new EventStore(sql, (fn) => fn(), null, null, edge && { replies: edge, pages: null }),
    reads: () => read,
    zero: () => (read = 0),
    cold: async () => {
      await w.store.runsIdle();
      w.store = new EventStore(sql, (fn) => fn(), null, null, edge && { replies: edge, pages: null });
    },
  };
  return w;
}

let n = 0;
const msg = (grp: string, text: string, reply?: number, topic?: number, id = `m${++n}`): Envelope =>
  ({ id, seq: 0, ts: 1_000 + n, kind: "event", source: { id: "u1", name: "u1" }, priority: "happening", channel: grp, data: { text }, ...(reply ? { reply: { seq: reply } } : {}), ...(topic ? { topic } : {}) }) as unknown as Envelope;
const card = (grp: string, id: string, state: string, reply?: number): Envelope =>
  ({ id, seq: 0, ts: 9_000, kind: "event", channel: grp, source: { id: "u1", name: "u1" }, dedupeKey: id, priority: "happening", ...(reply ? { reply: { seq: reply } } : {}), data: { title: "回合", severity: "info", card: { state, ...(state === "going" ? {} : { parts: [{ text: "好了" }] }) } } }) as Envelope;
const key = (l: Envelope[]) => l.map((e) => `${e.seq}:${e.id}:${JSON.stringify(e.data)}:${e.reply?.seq ?? ""}`);
const truth = (sql: SqlStorage, room: string, seq: number, scan: number) => new EventStore(sql, (fn) => fn()).inChannel(room, seq, scan).filter((e) => e.reply?.seq === seq);

test("#1957 随机写入 + 冷唤醒: 回复段与读库逐条相同 (含开张卡按旧号落定, 覆盖写, 原地改, 清群)", async () => {
  const w = world(fakeEdge());
  const live: Envelope[] = [];
  let seed = 7;
  const rnd = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % k);
  for (let i = 0; i < 300; i++) live.push(w.store.put(msg(GROUPS[rnd(2)]!, `t${i}`, live.length && rnd(3) === 0 ? live[rnd(live.length)]!.seq : undefined, rnd(8) === 0 ? 7 : undefined)));
  const scan = 40;
  let cards = 0;
  const open: { g: string; id: string; reply?: number }[] = [];
  for (let round = 0; round < 160; round++) {
    const op = rnd(12);
    const g = GROUPS[rnd(2)]!;
    if (op < 4) live.push(w.store.put(msg(g, `n${round}`, rnd(2) ? live[live.length - 1 - rnd(Math.min(60, live.length))]!.seq : undefined, rnd(6) === 0 ? 7 : undefined)));
    else if (op === 4) {
      const old = live[rnd(live.length)]!;
      live.push(w.store.put(msg(old.channel ?? g, `ow${round}`, old.reply?.seq, undefined, old.id)));
    } else if (op === 5) {
      const old = live[rnd(live.length)]!;
      w.store.rewrite({ ...old, data: { text: `re${round}` } } as unknown as Envelope);
    } else if (op === 6) {
      const c = { g, id: `card${++cards}`, reply: rnd(2) ? live[live.length - 1 - rnd(Math.min(30, live.length))]!.seq : undefined };
      w.store.pendOpen(card(c.g, c.id, "going", c.reply)), open.push(c);
    } else if (op === 7 && open.length) {
      const c = open.splice(rnd(open.length), 1)[0]!;
      w.store.settleInPlace(card(c.g, c.id, "done", c.reply));
    } else if (op === 8) await w.cold();
    else if (op === 9 && round === 120) w.store.clearGroup(g, live[150]!.seq);
    for (let k = 0; k < 3; k++) {
      const at = live[live.length - 1 - rnd(Math.min(200, live.length))]!;
      const room = at.channel ?? g;
      await w.store.warmReplies(room);
      assert.deepEqual(key(w.store.repliesTo(room, at.seq, scan)), key(truth(w.sql, room, at.seq, scan)), `round ${round} op ${op} ${room}@${at.seq}`);
    }
  }
});

test("#1957 同一条在冷实例上反复问 thread: 改前每个冷实例整段 2000 行, 改后只补读新来的", async () => {
  const run = async (edge: RepliesEdge | null) => {
    const w = world(edge);
    const root = w.store.put(msg("g1", "@a 干活"));
    for (let i = 0; i < 2500; i++) w.store.put(msg(i % 3 ? "g1" : "g2", `闲聊${i}`, i % 50 === 0 ? root.seq : undefined));
    let total = 0;
    for (let k = 0; k < 10; k++) {
      await w.cold();
      for (let i = 0; i < 5; i++) w.store.put(msg("g1", `新${k}-${i}`));
      await w.store.warmReplies("g1");
      w.zero();
      const got = key(w.store.repliesTo("g1", root.seq, 2000));
      total += w.reads();
      assert.deepEqual(got, key(truth(w.sql, "g1", root.seq, 2000)));
    }
    return total;
  };
  const before = await run(null);
  const after = await run(fakeEdge());
  console.log(`同一条 thread 在 10 个冷实例上各问一次 (群里这条之后 2,500 行): ev 读行 改前 ${before} 改后 ${after}`);
  assert.ok(before >= 10 * 1600, `改前每个冷实例整段: ${before}`);
  assert.ok(after <= 2000 + 10 * 5, `改后首读一次, 之后只补读新来的: ${after}`);
});
