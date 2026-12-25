import assert from "node:assert/strict";
import { test } from "node:test";
import { FileStore } from "../src/files/store";
import { memSql } from "./sql";

// #1562: 每天清理 cron 开冷迁移先数候选, 原来整表扫 file; 改走只收 R2 已传完文件的部分索引 file_cold, 结果不变
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 25);

function seed() {
  const sql = memSql();
  const files = new FileStore(sql, undefined, undefined);
  const ids: string[] = [];
  for (let i = 0; i < 300; i++) {
    const store = i % 5 === 0 ? "cfd" : "r2";
    const f = files.create("g", `f${i}.bin`, 10, "a/b", "owner", store, NOW - (i % 200) * DAY);
    if (i % 7 !== 0) files.done(f.id, 10);
    if (i % 3 === 0) files.touch(f.id, NOW - (i % 40) * DAY);
    ids.push(f.id);
  }
  return { sql, files, ids };
}

// 改前的写法, 作对照
function old(sql: SqlStorage, coldDays: number, skip: string[], limit: number) {
  const w = "done = 1 AND store != ? AND id NOT IN (SELECT value FROM json_each(?)) AND COALESCE(last_dl, created) < ?";
  const args = ["cfd", JSON.stringify(skip), NOW - coldDays * DAY];
  return {
    total: sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM file WHERE ${w}`, ...args).one().n,
    rows: sql.exec<{ id: string }>(`SELECT id FROM file WHERE ${w} ORDER BY created LIMIT ?`, ...args, limit).toArray().map((r) => r.id),
  };
}

test("冷迁移候选: 数目与前几个和改前逐条一致 (含 skip, 含 limit 0)", () => {
  const { sql, files, ids } = seed();
  for (const [days, skip, limit] of [[90, [], 0], [90, [], 20], [30, ids.slice(0, 50), 10], [365, [], 500]] as const) {
    const got = files.candidates("cfd", days, [...skip], limit, NOW);
    const want = old(sql, days, [...skip], limit);
    assert.equal(got.total, want.total);
    assert.deepEqual(got.rows.map((r) => r.id), want.rows);
  }
  assert.ok(old(sql, 90, [], 0).total > 0);
});

test("冷迁移候选走 file_cold, 不整表扫; 非冷迁移与搬回 R2 照旧", () => {
  const { sql, files } = seed();
  const plans: string[][] = [];
  const spy = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^SELECT COUNT/.test(q)) plans.push(sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((r) => r.detail));
      return sql.exec(q, ...b);
    },
  } as unknown as SqlStorage;
  const cold = new FileStore(spy, undefined, undefined);
  cold.candidates("cfd", 90, [], 0, NOW);
  assert.ok(plans[0]!.some((l) => l.includes("USING INDEX file_cold")), plans[0]!.join(" | "));
  assert.ok(!plans[0]!.some((l) => l === "SCAN file"));
  // 索引里只有 R2 上传完的: 300 个里 R2 240 个, 其中没传完的去掉
  const inIdx = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM file INDEXED BY file_cold WHERE done = 1 AND store = 'r2' AND COALESCE(last_dl, created) < ?", NOW + DAY).one().n;
  assert.equal(inIdx, sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM file WHERE done = 1 AND store = 'r2'").one().n);
  assert.equal(files.candidates("cfd", 0, [], 10, NOW).total, sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM file WHERE done = 1 AND store != 'cfd'").one().n);
  assert.equal(files.candidates("r2", 0, [], 10, NOW).total, sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM file WHERE done = 1 AND store != 'r2' AND size <= ?", 95 * 1024 * 1024).one().n);
});
