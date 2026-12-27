import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// 工具是 .mjs, 按地址动态导入 (不进 tsc 类型检查)
const { bucket, calibrate } = await import(String(new URL("../../tools/cf-load.mjs", import.meta.url)));

// #22110 A: 一次 INSERT INTO ev 在 DO 账单上写几行 = 行本身 + 自增序列 + 每个命中的索引 (含 id 唯一索引, 部分索引按 WHERE 判)
function rowsOf(sql: SqlStorage, id: string): number {
  const idx = sql.exec<{ name: string; sql: string | null }>("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ev'").toArray();
  let n = 2;
  for (const i of idx) {
    const where = i.sql?.match(/\bWHERE\s+(.+)$/is)?.[1];
    n += where ? sql.exec<{ c: number }>(`SELECT COUNT(*) AS c FROM ev WHERE id = ? AND (${where})`, id).one().c : 1;
  }
  return n;
}

let k = 0;
function put(extra: Partial<Envelope>): number {
  const sql = memSql();
  const store = new EventStore(sql, (fn) => fn());
  const id = `e_${++k}`;
  store.put({ id, seq: 0, ts: 1, kind: "event", source: { id: "ctx:a", name: "a" }, priority: "happening", data: { title: "x" }, channel: "g1", ...extra } as Envelope);
  return rowsOf(sql, id);
}

test("ev 每种形状插一次写几行: 群流 4, 议题里 5, 去重键 +1, cid 不加 (#1895 不建 ev_cid)", () => {
  const stream = put({});
  const inTopic = put({ topic: 7 });
  assert.equal(stream, 4);
  assert.equal(inTopic, stream + 1);
  assert.equal(put({ cid: "c1" }), stream);
  assert.equal(put({ topic: 7, cid: "c1" }), inTopic);
  assert.equal(put({ dedupeKey: "k" }), stream + 1);
});

test("满载模型的标定: 每个入口的计量均值落在结构行数之间, 全部 ev 插入都归到了入口", () => {
  const model = JSON.parse(readFileSync(new URL("../../tools/cf-load-model.json", import.meta.url), "utf8"));
  const snap = JSON.parse(readFileSync(new URL(`../../${model.calib.snap}`, import.meta.url), "utf8"));
  const hour = snap.hours[model.calib.hour];
  const lo = put({});
  const hi = put({ topic: 7, cid: "c1", dedupeKey: "k" });
  const b = bucket(model, hour) as Record<string, { n: number; w: number }>;
  for (const [id, x] of Object.entries(b)) if (x.n) assert.ok(x.w / x.n >= lo && x.w / x.n <= hi, `${id} 每次 ${(x.w / x.n).toFixed(2)} 行`);
  const all = hour.rows.filter((r: { stmt: string }) => r.stmt.startsWith("INSERT INTO ev ")).reduce((s: number, r: { w: number }) => s + r.w, 0);
  assert.equal(Object.values(b).reduce((s, x) => s + x.w, 0), all);
  assert.equal(all, model.refs.beforeHour);
  assert.ok(calibrate(model, hour).per.topicCreate < calibrate(model, hour, { after: false }).per.topicCreate);
});
