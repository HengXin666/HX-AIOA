import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";
import { WakeLab, readers } from "./wake-harness";

// #1462 ev_grp 只收议题行: 群流进 ev_stream, 议题行进 ev_grp_topic, 不相交; 普通群消息少写 1 个索引行, 混合读两路归并, 结果与改前一致

const OLD_GRP = "CREATE INDEX ev_grp ON ev (grp, seq) WHERE grp IS NOT NULL";
const NEW_GRP = "CREATE INDEX ev_grp_topic ON ev (grp, seq) WHERE grp IS NOT NULL AND topic IS NOT NULL";
const toOld = (sql: SqlStorage) => {
  sql.exec("DROP INDEX IF EXISTS ev_grp_topic");
  sql.exec(OLD_GRP);
};
const indexes = (sql: SqlStorage) => sql.exec<{ name: string; sql: string | null }>("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ev' ORDER BY name").toArray();

// CF 写行 = 表行 + 收下它的每个索引 (部分索引按 WHERE 判); 不含 sqlite_sequence (workerd 实测每次插入另 +1)
function rowCost(sql: SqlStorage, seq: number): number {
  let n = 1;
  for (const ix of indexes(sql)) {
    const where = ix.sql ? /\bWHERE\b([\s\S]*)$/i.exec(ix.sql)?.[1] : undefined;
    n += where ? sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ev WHERE seq = ? AND (${where})`, seq).one().n : 1;
  }
  return n;
}

// 同 ev-index-slim 的一天样本 (cf-baseline 第 25 节 1,000 条/天): 一半人发带 cid, 一半 Agent; 每 10 条一条发进议题
const msg = (i: number): Envelope => {
  const human = i % 2 === 0;
  return {
    id: `m${i}`,
    ts: 1000 + i,
    kind: "event",
    channel: `g${i % 4}`,
    source: human ? { id: "user:u1", name: "u1" } : { id: `agent${i % 3}`, name: `agent${i % 3}` },
    priority: "happening",
    data: { text: `${i}` },
    ...(human ? { by: "u1", cid: `c${i}` } : {}),
    ...(i % 10 === 9 ? { topic: 7 } : {}),
  } as unknown as Envelope;
};

function writesPerMessage(old: boolean): number {
  const sql = memSql();
  const store = new EventStore(sql, (fn) => fn());
  if (old) toOld(sql);
  let rows = 0;
  for (let i = 0; i < 1000; i++) rows += rowCost(sql, store.put(msg(i)).seq);
  return rows / 1000;
}

test("每条消息写行: 样本 4.5 -> 3.6, 普通群消息 4 -> 3 (含 sqlite_sequence 即 5 -> 4), 议题消息不变", () => {
  const before = writesPerMessage(true);
  const after = writesPerMessage(false);
  assert.equal(before, 4.5);
  assert.equal(after, 3.6);
  // 1,000 条/天, 议题占 10% → 省 900 行/天
  assert.equal(Math.round((before - after) * 1000), 900);
  for (const old of [true, false]) {
    const sql = memSql();
    const store = new EventStore(sql, (fn) => fn());
    if (old) toOld(sql);
    const plain = store.put(msg(1)).seq;
    const cid = store.put(msg(2)).seq;
    const topic = store.put(msg(9)).seq;
    assert.deepEqual([rowCost(sql, plain), rowCost(sql, cid), rowCost(sql, topic)], old ? [4, 5, 4] : [3, 4, 4]);
  }
});

// 混合样本: 4 个群, 每 6 条一条进议题, 偶数人发带 cid, 每 13 条撤回 (墓碑), 每 7 条指标, 每 17 条带去重键
const mixed = (i: number): Envelope => {
  if (i % 7 === 0) return { id: `x${i}`, ts: 1000 + i, kind: "metric", source: { id: "probe", name: "probe" }, priority: "happening", subject: "cpu", data: { values: { v: i } } } as unknown as Envelope;
  const human = i % 2 === 0;
  return {
    id: `x${i}`,
    ts: 1000 + i,
    kind: "event",
    channel: `g${i % 4}`,
    source: human ? { id: "user:u1", name: "u1" } : { id: `agent${i % 3}`, name: `agent${i % 3}` },
    priority: "happening",
    data: { text: `${i}` },
    ...(human ? { by: "u1", cid: `c${i}` } : {}),
    ...(i % 6 === 5 ? { topic: 100 + (i % 4) } : {}),
    ...(i % 13 === 0 ? { deleted: { at: 5000 + i } } : {}),
    ...(i % 17 === 0 ? { dedupeKey: `d${i}` } : {}),
  } as unknown as Envelope;
};

function seeded(old: boolean) {
  const sql = memSql();
  const store = new EventStore(sql, (fn) => fn());
  if (old) toOld(sql);
  for (let i = 1; i <= 2400; i++) store.put(mixed(i));
  return { sql, store };
}

const seqs = (l: Envelope[]) => l.map((e) => e.seq);
const raw = (sql: SqlStorage, q: string, ...b: unknown[]) => sql.exec<{ seq: number }>(q, ...b).toArray().map((r) => r.seq);

// 改前 store.ts 的混合读原文 (整群 ev_grp)
function oldReads(sql: SqlStorage) {
  const one = (q: string, ...b: unknown[]) => raw(sql, q, ...b)[0] ?? null;
  return {
    inChannel: raw(sql, "SELECT seq FROM ev WHERE grp = ? AND seq > ? ORDER BY seq LIMIT ?", "g1", 300, 50),
    groupBefore: raw(sql, "SELECT seq FROM ev WHERE grp = ? AND seq < ? ORDER BY seq DESC LIMIT ?", "g1", 2000, 50).reverse(),
    groupHead: raw(sql, "SELECT seq FROM ev WHERE grp = ? AND seq < ? ORDER BY seq DESC LIMIT ?", "g2", Number.MAX_SAFE_INTEGER, 1),
    unread: sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM (SELECT 1 FROM ev WHERE grp = ? AND seq > ? AND seq < ? AND gone IS NULL AND COALESCE(json_extract(body, '$.by'), '') <> ? LIMIT ?)", "g1", 100, 2200, "u1", 99).one().n,
    unreadAll: sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM (SELECT 1 FROM ev WHERE grp = ? AND seq > ? AND seq < ? AND gone IS NULL AND COALESCE(json_extract(body, '$.by'), '') <> ? LIMIT ?)", "g3", 0, 9e15, "u1", 99999).one().n,
    lastBy: one("SELECT seq FROM ev WHERE grp = ? AND json_extract(body, '$.source.id') = ? ORDER BY seq DESC LIMIT 1", "g1", "agent1"),
    lastByNone: one("SELECT seq FROM ev WHERE grp = ? AND json_extract(body, '$.source.id') = ? ORDER BY seq DESC LIMIT 1", "g1", "nobody"),
    lastBefore: one("SELECT seq FROM ev WHERE grp = ? AND ts < ? ORDER BY seq DESC LIMIT 1", "g3", 2500),
    sinceIn: raw(sql, "SELECT seq FROM ev WHERE seq > ? AND grp IN (?, ?, ?) ORDER BY seq LIMIT ?", 500, "g0", "g1", "g3", 80),
    recentIn: raw(sql, "SELECT seq FROM ev WHERE grp IN (?, ?, ?) ORDER BY seq DESC LIMIT ?", "g0", "g1", "g3", 80).reverse(),
    mailAlive: sql.exec<{ id: string }>("SELECT id FROM ev WHERE grp = ? AND gone IS NULL ORDER BY id", "g2").toArray().map((r) => r.id),
    groups: sql.exec<{ c: string }>("SELECT grp AS c FROM ev WHERE grp IS NOT NULL GROUP BY grp ORDER BY MIN(seq)").toArray().map((r) => r.c),
  };
}

function newReads(sql: SqlStorage, store: EventStore) {
  return {
    inChannel: seqs(store.inChannel("g1", 300, 50)),
    groupBefore: seqs(store.groupBefore("g1", 2000, 50)),
    groupHead: seqs(store.groupBefore("g2", Number.MAX_SAFE_INTEGER, 1)),
    unread: store.unreadBetween("g1", 100, 2200, "u1", 99),
    unreadAll: store.unreadBetween("g3", 0, 9e15, "u1", 99999),
    lastBy: store.lastBy("g1", "agent1"),
    lastByNone: store.lastBy("g1", "nobody"),
    lastBefore: store.lastBefore("g3", 2500),
    sinceIn: seqs(store.sinceIn(["g0", "g1", "g3"], 500, 80)),
    recentIn: seqs(store.recentIn(["g0", "g1", "g3"], 80)),
    // 邮件对账与 chat-ids 迁移的新写法 (mail/service.ts, chat-ids-migrate.ts)
    mailAlive: sql.exec<{ id: string }>("SELECT id FROM ev WHERE grp = ?1 AND topic IS NULL AND gone IS NULL UNION ALL SELECT id FROM ev WHERE grp = ?1 AND topic IS NOT NULL AND gone IS NULL", "g2").toArray().map((r) => r.id).sort(),
    groups: sql.exec<{ c: string }>("SELECT c FROM (SELECT grp AS c, MIN(seq) AS m FROM ev WHERE grp IS NOT NULL AND topic IS NULL GROUP BY grp UNION ALL SELECT grp, MIN(seq) FROM ev WHERE grp IS NOT NULL AND topic IS NOT NULL GROUP BY grp) GROUP BY c ORDER BY MIN(m)").toArray().map((r) => r.c),
  };
}

test("混合读 (群流 + 议题), sinceIn / recentIn 补拉, 邮件对账, 迁移列群: 与改前逐条一致", () => {
  const { sql, store } = seeded(false);
  const got = newReads(sql, store);
  const want = oldReads(sql);
  assert.deepEqual(got, want);
  // 样本真带议题行与墓碑, 不是空对空
  assert.ok(got.inChannel.length === 50 && got.groupBefore.length === 50 && got.sinceIn.length === 80);
  assert.ok(raw(sql, "SELECT seq FROM ev WHERE grp = 'g1' AND topic IS NOT NULL AND seq > 300 LIMIT 1").length === 1);
  assert.ok(got.lastBy !== null && got.lastByNone === null && got.unread > 0);
});

test("clearGroup 拆两条 DELETE: 删的条数与剩下的行和改前一样", () => {
  const a = seeded(true);
  const b = seeded(false);
  const want = a.sql.exec("DELETE FROM ev WHERE grp = ? AND seq < ?", "g1", 1500).rowsWritten;
  assert.equal(b.store.clearGroup("g1", 1500), want);
  assert.ok(want > 0);
  const left = (sql: SqlStorage) => raw(sql, "SELECT seq FROM ev ORDER BY seq");
  assert.deepEqual(left(b.sql), left(a.sql));
});

test("seq 补拉, cid 去重, dedupe, 墓碑: 结果与查询计划都不变", () => {
  const a = seeded(true);
  const b = seeded(false);
  const run = (s: EventStore) => ({
    since: seqs(s.since(700, 100)),
    cid: seqs(s.byCid("c400", 0)),
    dedupe: s.byDedupe("agent1|d17")?.seq ?? null,
    prefix: seqs(s.byDedupePrefix("user:u1|d")),
    floor: (s.pruneTombstones(5000 + 1300), s.floor()),
  });
  assert.deepEqual(run(b.store), run(a.store));
  const plan = (q: string, ...p: unknown[]) => b.sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...p).toArray().map((r) => r.detail).join(" | ");
  assert.match(plan("SELECT seq, body FROM ev WHERE cid = ? AND ts >= ?", "c1", 0), /USING INDEX ev_cid/);
  assert.match(plan("SELECT seq, body FROM ev WHERE dedupe = ? ORDER BY seq DESC LIMIT 1", "x"), /USING INDEX ev_dedupe/);
  assert.match(plan("DELETE FROM ev WHERE gone < ?", 1), /USING INDEX ev_gone/);
  assert.match(plan("SELECT seq, body FROM ev WHERE seq > ? ORDER BY seq LIMIT ?", 1, 1), /INTEGER PRIMARY KEY/);
});

test("EXPLAIN: 混合读两路都 SEARCH 部分索引并按 seq 归并, 没有 SCAN ev, 没有临时排序", () => {
  const { sql } = seeded(false);
  const out: string[] = [];
  const wrapped = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*(select|delete)/i.test(q) && /\bev\b/.test(q)) out.push(sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((r) => r.detail).join(" | "));
      return sql.exec(q, ...b);
    },
  } as unknown as SqlStorage;
  const s = new EventStore(wrapped, (fn) => fn());
  out.length = 0;
  s.inChannel("g1", 300, 50);
  s.groupBefore("g1", 2000, 50);
  s.unreadBetween("g1", 100, 2200, "u1", 99);
  s.lastBy("g1", "agent1");
  s.lastBefore("g3", 2500);
  s.sinceIn(["g0", "g1"], 500, 50);
  s.recentIn(["g0", "g1"], 50);
  assert.ok(out.length >= 9);
  for (const p of out) {
    // 游标增量另查原地落定过的行 (#1463), 走 ev_rev; 内存落定记录的起点取 MAX(rev) 走覆盖索引 (#1552)
    if (/USING (COVERING )?INDEX ev_rev/.test(p)) {
      assert.match(p, /SEARCH ev USING (COVERING )?INDEX ev_rev \(rev>\?\)/, p);
      continue;
    }
    assert.match(p, /MERGE \(UNION ALL\)/, p);
    assert.match(p, /SEARCH ev USING INDEX ev_stream \(grp=\?/, p);
    assert.match(p, /SEARCH ev USING INDEX ev_grp_topic \(grp=\?/, p);
    assert.doesNotMatch(p, /SCAN ev\b|TEMP B-TREE/, p);
  }
  out.length = 0;
  s.clearGroup("g2", 100);
  assert.equal(out.length, 2);
  assert.match(out[0]!, /SEARCH ev USING INDEX ev_stream \(grp=\? AND seq<\?\)/);
  assert.match(out[1]!, /SEARCH ev USING INDEX ev_grp_topic \(grp=\? AND seq<\?\)/);
  const plan = (q: string, ...p: unknown[]) => sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...p).toArray().map((r) => r.detail).join(" | ");
  const mail = plan("SELECT id FROM ev WHERE grp = ?1 AND topic IS NULL AND gone IS NULL UNION ALL SELECT id FROM ev WHERE grp = ?1 AND topic IS NOT NULL AND gone IS NULL", "g2");
  assert.match(mail, /ev_stream \(grp=\?\).*ev_grp_topic \(grp=\?\)/, mail);
  assert.doesNotMatch(mail, /SCAN ev\b/, mail);
});

test("索引: 新库只有 ev_grp_topic 没有 ev_grp; 旧库唤醒后 ev_grp 删掉, 其余索引都在", () => {
  const fresh = memSql();
  new EventStore(fresh, (fn) => fn());
  const names = (sql: SqlStorage) => indexes(sql).map((i) => i.name);
  assert.ok(names(fresh).includes("ev_grp_topic"));
  assert.ok(!names(fresh).includes("ev_grp"));
  const old = memSql();
  new EventStore(old, (fn) => fn());
  toOld(old);
  assert.ok(names(old).includes("ev_grp") && !names(old).includes("ev_grp_topic"));
  new EventStore(old, (fn) => fn());
  const after = names(old);
  assert.ok(!after.includes("ev_grp"));
  for (const keep of ["ev_cid", "ev_dedupe", "ev_gone", "ev_grp_topic", "ev_kind_rare", "ev_stream", "ev_topic"]) assert.ok(after.includes(keep), keep);
  assert.equal(indexes(old).find((i) => i.name === "ev_grp_topic")?.sql, NEW_GRP);
});

// 真 workerd: 旧库换部署后第一次唤醒先建 ev_grp_topic 再删 ev_grp, 一次付清; 第二次起碰这两个索引的语句 0 读 0 写
const lab = new WakeLab();
after(() => lab.close());

test("旧库升级 (真 workerd): 首唤醒建新删旧, 第二次唤醒零读零写", async () => {
  const EV = 2_000;
  assert.deepEqual(await lab.seed(10, EV, 0), {});
  await lab.wake();
  // 旧库: 索引是旧版的, 缓存那一行也是 #1462 之前写的, 没有 ev_grp_topic 这条 (#1473 换部署不再整批重跑)
  await lab.raw(["DROP INDEX ev_grp_topic", OLD_GRP, "DELETE FROM schema_ver"]);
  lab.deploy("v-1462");
  const up = await lab.wake();
  const create = up.rows.find((r) => /CREATE INDEX IF NOT EXISTS ev_grp_topic/.test(r.stmt));
  assert.ok(create && create.r >= EV, readers(up).join("\n"));
  const [idx] = (await lab.raw(["SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('ev_grp', 'ev_grp_topic') ORDER BY name"])) as [{ name: string }[]];
  assert.deepEqual(idx.map((r) => r.name), ["ev_grp_topic"]);
  for (let i = 0; i < 2; i++) {
    const w = await lab.wake();
    const touched = w.rows.filter((r) => /ev_grp/.test(r.stmt) && (r.r > 0 || r.w > 0));
    assert.deepEqual(touched, [], readers(w).join("\n"));
    assert.equal(w.written, 0);
  }
});
