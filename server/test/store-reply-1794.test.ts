import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// #1794 第四片: ctx turn / thread 的群尾巴扫描 (某条之后 2000 行里回复它的) 尾巴盖得住从尾巴挑, 否则只第一次读库;
// 任意写入 (新消息, 覆盖写换新号, 原地改, 清群) 之后 repliesTo 与 inChannel(...).filter 读库逐条相同, inChannel 走尾巴时也与读库相同
const GROUPS = ["g1", "g2"];

function world() {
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
  const store = new EventStore(sql, (fn) => fn());
  let n = 0;
  const msg = (grp: string, text: string, reply?: number, topic?: number, id = `m${++n}`): Envelope =>
    ({ id, seq: 0, ts: 1_000 + n, kind: "event", source: { id: "u1", name: "u1" }, priority: "happening", channel: grp, data: { text }, ...(reply ? { reply: { seq: reply } } : {}), ...(topic ? { topic } : {}) }) as unknown as Envelope;
  return { sql, store, msg, reads: () => read, zero: () => (read = 0) };
}

const key = (l: Envelope[]) => l.map((e) => `${e.seq}:${e.id}:${JSON.stringify(e.data)}:${e.reply?.seq ?? ""}`);

function truth(sql: ReturnType<typeof memSql>, room: string, seq: number, scan: number) {
  const fresh = new EventStore(sql, (fn) => fn());
  return { replies: fresh.inChannel(room, seq, scan).filter((e) => e.reply?.seq === seq), window: fresh.inChannel(room, seq, scan) };
}

for (const withTail of [false, true]) {
  test(`#1794 随机写入后回复段与读库相同 (${withTail ? "有尾巴" : "冷实例无尾巴"})`, () => {
    const w = world();
    const live: Envelope[] = [];
    let seed = withTail ? 11 : 5;
    const rnd = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % k);
    for (let i = 0; i < 300; i++) live.push(w.store.put(w.msg(GROUPS[rnd(2)]!, `t${i}`, live.length && rnd(3) === 0 ? live[rnd(live.length)]!.seq : undefined, rnd(8) === 0 ? 7 : undefined)));
    if (withTail) w.store.recent(120);
    const scan = 40;
    for (let round = 0; round < 120; round++) {
      const op = rnd(10);
      const g = GROUPS[rnd(2)]!;
      if (op < 4) live.push(w.store.put(w.msg(g, `n${round}`, rnd(2) ? live[live.length - 1 - rnd(Math.min(60, live.length))]!.seq : undefined, rnd(6) === 0 ? 7 : undefined)));
      else if (op === 4) {
        const old = live[rnd(live.length)]!;
        live.push(w.store.put(w.msg(old.channel ?? g, `ow${round}`, old.reply?.seq, undefined, old.id)));
      } else if (op === 5) {
        const old = live[rnd(live.length)]!;
        w.store.rewrite({ ...old, data: { text: `re${round}` } } as unknown as Envelope);
      } else if (op === 6 && round === 90) w.store.clearGroup(g, live[150]!.seq);
      for (let k = 0; k < 4; k++) {
        const at = live[live.length - 1 - rnd(Math.min(200, live.length))]!;
        const room = at.channel ?? g;
        const want = truth(w.sql, room, at.seq, scan);
        assert.deepEqual(key(w.store.repliesTo(room, at.seq, scan)), key(want.replies), `round ${round} replies ${room}@${at.seq}`);
        assert.deepEqual(key(w.store.inChannel(room, at.seq, scan)), key(want.window), `round ${round} window ${room}@${at.seq}`);
      }
    }
  });
}

test("#1794 同一条反复问回合回复: 冷实例只第一次读库, 之后新回复追加不读库", () => {
  const w = world();
  const root = w.store.put(w.msg("g1", "@a 干活"));
  for (let i = 0; i < 50; i++) w.store.put(w.msg("g1", `闲聊${i}`));
  w.zero();
  assert.equal(w.store.repliesTo("g1", root.seq, 2000).length, 0);
  const first = w.reads();
  assert.ok(first >= 50, `第一次读了这条之后的整段: ${first}`);
  w.zero();
  for (let i = 0; i < 5; i++) assert.equal(w.store.repliesTo("g1", root.seq, 2000).length, 0);
  assert.equal(w.reads(), 0, "之后不再读库");
  const r = w.store.put(w.msg("g1", "做完了", root.seq));
  w.zero();
  assert.deepEqual(w.store.repliesTo("g1", root.seq, 2000).map((e) => e.id), [r.id]);
  assert.equal(w.reads(), 0, "新回复入库时已追加");
});

test("#1794 尾巴盖得住时群尾巴扫描不读库", () => {
  const w = world();
  const root = w.store.put(w.msg("g1", "@a 干活"));
  for (let i = 0; i < 30; i++) w.store.put(w.msg(i % 2 ? "g1" : "g2", `x${i}`, i === 7 ? root.seq : undefined));
  w.store.recent(100);
  w.zero();
  assert.equal(w.store.repliesTo("g1", root.seq, 2000).length, 1);
  assert.equal(w.store.inChannel("g1", root.seq, 5).length, 5);
  assert.equal(w.reads(), 0);
});
