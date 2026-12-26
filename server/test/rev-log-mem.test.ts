import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// #1552: 按游标增量读群 (GET /chats/{channel}/messages?since=) 原来每次走 ev_rev 读 "rev 在游标之后且 seq 不在之后" 的全部群的行再按群筛;
// 改后实例起点之后的原地落定记在内存, 先按群筛再按 seq 取 (多半在尾巴里)。结果与读库一致, 游标早于起点照旧读库
const GROUPS = 20;
const SRC = { id: "ctx:g1", name: "A", type: "agent" };
const card = (id: string, grp: string, state: "going" | "done", topic?: number) =>
  ({ id, seq: 0, ts: 1000, kind: "event", source: SRC, channel: grp, dedupeKey: `bridge:${id}`, priority: "happening", data: { title: id, card: { state, parts: [{ type: "text", text: state }] } }, ...(topic ? { topic } : {}) }) as unknown as Envelope;

function counted(sql = memSql()) {
  const n = { rev: 0, grp: 0, old: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    // 近似 CF rowsRead: ev_rev 区间里 rev 在游标之后的行都要回表看 seq 与群 (群条件不在索引里)
    if (/INDEXED BY ev_rev WHERE rev IS NOT NULL AND rev >/.test(q)) n.rev += exec<{ n: number }>("SELECT COUNT(*) AS n FROM ev INDEXED BY ev_rev WHERE rev IS NOT NULL AND rev > ?", b[0]).one().n;
    // #1630 按群走 ev_grp_rev: 只扫本群 rev 在游标之后的; old 是同一次读改前走 ev_rev 要扫的行
    if (/INDEXED BY ev_grp_rev WHERE rev IS NOT NULL AND grp = \? AND rev >/.test(q)) {
      n.grp += exec<{ n: number }>("SELECT COUNT(*) AS n FROM ev INDEXED BY ev_grp_rev WHERE rev IS NOT NULL AND grp = ? AND rev > ?", b[0], b[1]).one().n;
      n.old += exec<{ n: number }>("SELECT COUNT(*) AS n FROM ev INDEXED BY ev_rev WHERE rev IS NOT NULL AND rev > ?", b[1]).one().n;
    }
    return exec(q, ...b);
  }) as SqlStorage["exec"];
  return { sql, n };
}

test("按游标增量读群: 原地落定从内存挑本群, 不再按 ev_rev 读全部群; 结果与读库一致; 游标早于起点读库", () => {
  const { sql, n } = counted();
  const s = new EventStore(sql, (fn) => fn());
  const grp = (i: number) => `g${i}`;
  // 每群两张进行中的卡 (一张议题里), 然后一条新消息把游标推过去
  for (let i = 0; i < GROUPS; i++) {
    s.put(card(`c${i}`, grp(i), "going"));
    s.put(card(`t${i}`, grp(i), "going", 9));
  }
  s.recent(300);
  const cursor = s.head();
  assert.equal(s.inChannelSince(grp(0), cursor, 50).length, 0); // 起点 = 现在的最大 rev
  // 各群的卡原地落定 (rev 递增, seq 不变)
  for (let i = 0; i < GROUPS; i++) {
    assert.ok(s.settleInPlace(card(`c${i}`, grp(i), "done")));
    assert.ok(s.settleInPlace(card(`t${i}`, grp(i), "done", 9)));
  }
  n.rev = 0;
  const reads: [string, string[]][] = [];
  for (let i = 0; i < GROUPS; i++) {
    reads.push([grp(i), s.inChannelSince(grp(i), cursor, 50).map((e) => `${e.id}:${(e.data as { card: { state: string } }).card.state}`)]);
    reads.push([`${grp(i)}~`, s.inChannelSince(grp(i), cursor, 50, true).map((e) => e.id)]);
  }
  const memRev = n.rev;
  // 同库新实例 (起点是现在, 游标早于起点): 读库, 结果应一样
  const fresh = new EventStore(sql, (fn) => fn());
  n.rev = n.grp = n.old = 0;
  const db: [string, string[]][] = [];
  for (let i = 0; i < GROUPS; i++) {
    db.push([grp(i), fresh.inChannelSince(grp(i), cursor, 50).map((e) => `${e.id}:${(e.data as { card: { state: string } }).card.state}`)]);
    db.push([`${grp(i)}~`, fresh.inChannelSince(grp(i), cursor, 50, true).map((e) => e.id)]);
  }
  console.log(`${GROUPS} 群各 2 张卡原地落定, 每群按游标读两次: 冷实例读库 改前 ev_rev ${n.old} 行 改后 ev_grp_rev ${n.grp} 行, 热实例内存 ${memRev} 行`);
  assert.deepEqual(reads, db);
  assert.deepEqual(reads[0], ["g0", ["c0:done", "t0:done"]]);
  assert.deepEqual(reads[1], ["g0~", ["c0"]]);
  assert.equal(memRev, 0);
  assert.equal(n.rev, 0, "冷实例按群读不再走 ev_rev");
  assert.ok(n.old >= GROUPS * 2 * GROUPS, `改前每次扫全部群的落定行: ${n.old}`);
  assert.ok(n.grp <= GROUPS * 2 * 2, `改后只扫本群的落定行: ${n.grp}`);
  // limit 截断与 full 同读库
  assert.deepEqual(s.inChannelSince(grp(3), cursor, 1).map((e) => e.id), fresh.inChannelSince(grp(3), cursor, 1).map((e) => e.id));
  // 清群后取不到 (与库一致)
  s.clearGroup(grp(5), Number.MAX_SAFE_INTEGER);
  assert.deepEqual(s.inChannelSince(grp(5), cursor, 50), []);
});
