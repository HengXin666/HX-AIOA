import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, Kind } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// ev 索引瘦身 (片 D): 整表 ev_kind 换成只收 metric/task/report 的部分索引, 每条消息少写一个索引行; ?kind 翻页与群内翻页照旧走索引, 结果不变

const OLD_KIND = "CREATE INDEX ev_kind ON ev (kind, seq)";

// 改前的库: 同一份建表, 索引换回整表 ev_kind (旧库唤醒时就是这样)
function oldSchema(sql: SqlStorage): void {
  sql.exec("DROP INDEX IF EXISTS ev_kind_rare");
  sql.exec(OLD_KIND);
}

const evIndexes = (sql: SqlStorage) => sql.exec<{ name: string; sql: string | null }>("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ev' ORDER BY name").toArray();

// 一行在 CF 计费的写行 = 表行 + 收下它的每个索引 (部分索引按 WHERE 判); 按库里真实索引定义算, 不写死索引表
function rowCost(sql: SqlStorage, seq: number): number {
  let n = 1;
  for (const ix of evIndexes(sql)) {
    const where = ix.sql ? /\bWHERE\b([\s\S]*)$/i.exec(ix.sql)?.[1] : undefined;
    n += where ? sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ev WHERE seq = ? AND (${where})`, seq).one().n : 1;
  }
  return n;
}

// 记账的 SqlStorage: INSERT 记新行代价, 按 id 删记旧行代价
function counted(sql: SqlStorage) {
  const box = { rows: 0 };
  const wrapped = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*DELETE FROM ev WHERE id = \?/i.test(q)) {
        for (const r of sql.exec<{ seq: number }>("SELECT seq FROM ev WHERE id = ?", b[0]).toArray()) box.rows += rowCost(sql, r.seq);
      }
      const out = sql.exec(q, ...b);
      if (/^\s*INSERT INTO ev\b/i.test(q) && /RETURNING seq/i.test(q)) {
        const rows = out.toArray() as { seq: number }[];
        for (const r of rows) box.rows += rowCost(sql, r.seq);
        return { ...out, toArray: () => rows, one: () => rows[0] };
      }
      return out;
    },
  } as unknown as SqlStorage;
  return { wrapped, box };
}

// 一天的消息样本 (同 cf-baseline 第 25 节 1,000 条/天): 一半人发 (带 cid 去重键), 一半 Agent; 每 10 条一条发进议题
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

function perMessage(old: boolean): number {
  const sql = memSql();
  new EventStore(sql, (fn) => fn());
  if (old) oldSchema(sql);
  const { wrapped, box } = counted(sql);
  const store = new EventStore(wrapped, (fn) => fn());
  if (old) {
    // 新代码的唤醒会把旧索引迁走; 计改前要在迁移之后再换回去
    oldSchema(sql);
  }
  for (let i = 0; i < 1000; i++) store.put(msg(i));
  return box.rows / 1000;
}

test("每条消息写行: 整表 ev_kind 换部分索引省 1 行 (#23241 去掉 ev_cid 后基数 3.1)", () => {
  const before = perMessage(true);
  const after = perMessage(false);
  assert.equal(before, 4.1);
  assert.equal(after, 3.1);
  // 1,000 条/天 → 省 1,000 行/天; 卡片 put (删 + 插) 每次再省 2 行
  assert.equal(Math.round((before - after) * 1000), 1000);
});

// 混合样本: 消息 (event) 里夹指标, 任务, 报告
const KIND_AT: [number, Kind][] = [[7, "metric"], [13, "task"], [29, "report"]];
const mixed = (i: number): Envelope => {
  const kind = KIND_AT.find(([m]) => i % m === 0)?.[1] ?? "event";
  const base = { id: `x${i}`, ts: 1000 + i, kind, source: { id: `s${i % 5}`, name: `s${i % 5}` }, priority: "happening" };
  if (kind === "metric") return { ...base, subject: "cpu", data: { values: { v: i } } } as unknown as Envelope;
  if (kind === "report") return { ...base, channel: "g1", data: { title: `r${i}`, markdown: "x" } } as unknown as Envelope;
  if (kind === "task") return { ...base, channel: "g1", data: { title: `t${i}`, status: "todo" } } as unknown as Envelope;
  return { ...base, channel: `g${i % 3}`, data: { text: `${i}` }, ...(i % 11 === 0 ? { topic: 3 } : {}) } as unknown as Envelope;
};

function seeded() {
  const sql = memSql();
  const store = new EventStore(sql, (fn) => fn());
  for (let i = 1; i <= 2000; i++) store.put(mixed(i));
  return { sql, store };
}

function planned(sql: SqlStorage) {
  const out: string[] = [];
  const wrapped = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*select/i.test(q) && /\bFROM ev\b/.test(q)) out.push(sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((r) => r.detail).join(" | "));
      return sql.exec(q, ...b);
    },
  } as unknown as SqlStorage;
  return { wrapped, out };
}

const seqs = (l: Envelope[]) => l.map((e) => e.seq);

// 翻页读法: ?kind 补拉 (since) 每种 kind 翻到底, 报告列表 (before) 翻到底, 群内翻页 (含议题与只要群流)
function pages(store: EventStore) {
  const out: Record<string, number[]> = {};
  for (const k of ["event", "metric", "task", "report"] as Kind[]) {
    const got: number[] = [];
    for (let from = 0; ; ) {
      const p = store.since(from, 100, k);
      got.push(...seqs(p));
      if (p.length < 100) break;
      from = p[p.length - 1]!.seq;
    }
    out[`since:${k}`] = got;
  }
  const rep: number[] = [];
  for (let before = Number.MAX_SAFE_INTEGER; ; ) {
    const p = store.before(before, 10, "report");
    rep.push(...seqs(p));
    if (p.length < 10) break;
    before = p[p.length - 1]!.seq;
  }
  out["before:report"] = rep;
  out["group:g1"] = seqs(store.groupBefore("g1", Number.MAX_SAFE_INTEGER, 50));
  out["group:g1:stream"] = seqs(store.groupBefore("g1", Number.MAX_SAFE_INTEGER, 50, true));
  out["channel:g2"] = seqs(store.inChannel("g2", 100, 50));
  out["channel:g2:stream"] = seqs(store.inChannel("g2", 100, 50, true));
  return out;
}

// 改前 store.ts 的两条 kind 查询原文
const OLD_SINCE = "SELECT seq FROM ev WHERE seq > ? AND kind = ? ORDER BY seq LIMIT ?";
const OLD_BEFORE = "SELECT seq FROM ev WHERE seq < ? AND kind = ? ORDER BY seq DESC LIMIT ?";

test("?kind 翻页与群内翻页: 换索引前后结果一样", () => {
  const { sql, store } = seeded();
  const after = pages(store);
  oldSchema(sql);
  const raw = (q: string, ...b: unknown[]) => sql.exec<{ seq: number }>(q, ...b).toArray().map((r) => r.seq);
  const before = pages({
    since: (from: number, limit: number, kind: Kind) => raw(OLD_SINCE, from, kind, limit).map((seq) => ({ seq })),
    before: (from: number, limit: number, kind: Kind) => raw(OLD_BEFORE, from, kind, limit).map((seq) => ({ seq })),
    groupBefore: store.groupBefore.bind(store),
    inChannel: store.inChannel.bind(store),
  } as unknown as EventStore);
  assert.deepEqual(after, before);
  for (const k of ["since:event", "since:metric", "since:task", "since:report", "before:report", "group:g1", "group:g1:stream", "channel:g2"]) assert.ok(after[k]!.length > 0, k);
  assert.equal(after["since:metric"]!.length, Math.floor(2000 / 7));
});

test("EXPLAIN: kind 翻页与群内翻页都走索引, 没有整表 SCAN ev", () => {
  const { sql } = seeded();
  const { wrapped, out } = planned(sql);
  const s2 = new EventStore(wrapped, (fn) => fn());
  const byKind: Record<string, string> = {};
  for (const k of ["event", "metric", "task", "report"] as Kind[]) {
    out.length = 0;
    s2.since(500, 100, k);
    byKind[`since:${k}`] = out.join(" ; ");
  }
  out.length = 0;
  s2.before(1500, 10, "report");
  byKind["before:report"] = out.join(" ; ");
  // 少见的 kind 走部分索引
  for (const k of ["since:metric", "since:task", "since:report", "before:report"]) assert.match(byKind[k]!, /USING INDEX ev_kind_rare \(kind=\? AND seq[<>]\?\)/, `${k}: ${byKind[k]}`);
  // event 走主键区间 (消息就是表里绝大多数行, 按 seq 顺序翻)
  assert.match(byKind["since:event"]!, /USING INTEGER PRIMARY KEY \(rowid>\?\)/, byKind["since:event"]);
  for (const p of Object.values(byKind)) assert.doesNotMatch(p, /SCAN ev\b|TEMP B-TREE/, p);

  out.length = 0;
  s2.groupBefore("g1", 1500, 50);
  s2.inChannel("g1", 100, 50);
  s2.unreadBetween("g1", 100, 1500, "u1", 99);
  s2.lastBefore("g1", 1800);
  // 混合读两路归并 (#1462)
  for (const p of out) assert.match(p, /MERGE \(UNION ALL\).*USING INDEX ev_stream \(grp=\?.*USING INDEX ev_grp_topic \(grp=\?/, p);
  out.length = 0;
  s2.groupBefore("g1", 1500, 50, true);
  s2.inChannel("g1", 100, 50, true);
  for (const p of out) assert.match(p, /USING INDEX ev_stream/, p);
});

test("event 翻页走主键: 一页多读的只是窗口里夹着的非 event 行", () => {
  const { sql, store } = seeded();
  const page = store.since(500, 100, "event");
  assert.equal(page.length, 100);
  const visited = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM ev WHERE seq > 500 AND seq <= ?", page[page.length - 1]!.seq).one().n;
  // 样本里非 event 约 24% (每 7/13/29 条一条), 一页 100 条消息多扫约 30 行; 线上指标与任务远少于消息
  assert.ok(visited < 140, `visited ${visited}`);
});

test("旧库唤醒: 删掉整表 ev_kind, 建部分索引; 去重, cid, 墓碑, 补拉索引不动", () => {
  const sql = memSql();
  new EventStore(sql, (fn) => fn());
  oldSchema(sql);
  assert.ok(evIndexes(sql).some((i) => i.name === "ev_kind"));
  new EventStore(sql, (fn) => fn());
  const names = evIndexes(sql).map((i) => i.name);
  assert.ok(!names.includes("ev_kind"));
  assert.ok(names.includes("ev_kind_rare"));
  for (const keep of ["ev_dedupe", "ev_gone", "ev_grp_topic", "ev_stream", "ev_topic"]) assert.ok(names.includes(keep), keep);
  // 再唤醒一次不再写
  new EventStore(sql, (fn) => fn());
  assert.deepEqual(evIndexes(sql).map((i) => i.name), names);
});
