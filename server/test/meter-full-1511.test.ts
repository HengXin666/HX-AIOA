import assert from "node:assert/strict";
import { test } from "node:test";
import { CF_SQL_LEGACY, type CfSqlHour, type CfSqlRest, type CfSqlRow } from "@hx-aioa/protocol";
import { MAX_REST, foldRest, intoHour, legacyHour, legacyRows } from "../src/sql-meter-hours";

// #1511: rest 满了淘汰最轻的入口进其他; 老格式 其他|其他 行读出时标遗留, 存的不动

const NOW = Date.parse("2026-12-24T18:10:00Z");
const AT = Date.parse("2026-12-24T18:00:00Z");
const row = (entry: string, stmt: string, r: number, w = 0, n = 1): CfSqlRow => ({ entry, stmt, n, r, w, ret: r });

test("rest 满 24 个入口时来了更重的: 最轻的整份并进其他, 新入口留下, 合计不变 (#1511)", () => {
  const rest: Record<string, CfSqlRest> = {};
  for (let i = 0; i < MAX_REST; i++) foldRest(rest, row(`e${i}`, `s${i}`, 10 + i));
  foldRest(rest, row("ctx/send · cli", "INSERT INTO ev", 0, 40));
  assert.ok(rest["ctx/send · cli"], "重的新入口留下");
  assert.equal(rest.e0, undefined, "最轻的 e0 被淘汰");
  assert.deepEqual([rest["其他"]?.n, rest["其他"]?.r, rest["其他"]?.stmt], [1, 10, "s0"]);
  assert.equal(Object.keys(rest).filter((k) => k !== "其他").length, MAX_REST);
  // 比最轻的还轻: 进其他
  foldRest(rest, row("GET /tiny", "SELECT 1", 1));
  assert.equal(rest["GET /tiny"], undefined);
  assert.equal(rest["其他"]?.r, 11);
  const total = (k: "r" | "w") => Object.values(rest).reduce((n, x) => n + x[k], 0);
  let r = 1 + 40 * 0;
  for (let i = 0; i < MAX_REST; i++) r += 10 + i;
  assert.equal(total("r"), r);
  assert.equal(total("w"), 40);
});

test("遗留键不占 24 个具名入口的位置 (#1511)", () => {
  const rest: Record<string, CfSqlRest> = {};
  foldRest(rest, row("其他", "其他", 500, 50));
  for (let i = 0; i < MAX_REST; i++) foldRest(rest, row(`e${i}`, "s", 1));
  assert.equal(rest[CF_SQL_LEGACY]?.w, 50);
  assert.equal(rest["其他"], undefined, "24 个具名入口都放得下");
});

test("小时桶溢出: 新的「其他」只剩轻入口, 重入口都按名字留着 (#1511)", () => {
  const rows: CfSqlRow[] = [];
  for (let i = 0; i < 80; i++) rows.push(row("GET /a", `a${i}`, 100_000));
  // 30 个入口溢出, 越往后越重: 旧规则第 25 个起不论多重都进其他
  for (let i = 0; i < 30; i++) rows.push(row(`hook ${i}`, "UPDATE x", 0, i + 1));
  const h = intoHour({}, rows, new Map(), 1, NOW)[AT]!;
  for (let i = 6; i < 30; i++) assert.ok(h.rest?.[`hook ${i}`], `hook ${i} 留在自己名下`);
  assert.equal(h.rest?.["其他"]?.w, 1 + 2 + 3 + 4 + 5 + 6, "其他只剩最轻的 6 个");
  assert.equal(h.rowsWritten, (30 * 31) / 2);
});

test("报表读出: 老格式 其他|其他 行改名为遗留, 入参不变 (#1511)", () => {
  const legacy: CfSqlRow = { entry: "其他", stmt: "其他", n: 9, r: 46_260, w: 4_354 };
  const rows = [row("GET /a", "a", 5), legacy];
  const out = legacyRows(rows);
  assert.deepEqual(out.map((x) => x.entry), ["GET /a", CF_SQL_LEGACY]);
  assert.equal(rows[1]!.entry, "其他", "存的那份不改");
  const h: CfSqlHour = { at: AT, wakes: 1, rowsRead: 0, rowsWritten: 1_310, entries: {}, rows: [legacy] };
  const lh = legacyHour(h);
  assert.equal(lh.rows[0]!.entry, CF_SQL_LEGACY);
  assert.equal(h.rows[0]!.entry, "其他");
  const plain: CfSqlHour = { ...h, rows: [row("GET /a", "a", 1)] };
  assert.equal(legacyHour(plain), plain, "没有老行原样返回");
});

test("满载推算: 已结算峰值小时 × 24 对红线, 当前小时和未结算的不算, 行写峰值小时列 lost (#1511)", async () => {
  const { fullLoadOf } = await import("../src/ctx/cf-full");
  const start = Date.parse("2026-12-24T00:00:00Z");
  const H = 3_600_000;
  const pts = (xs: number[]) => xs;
  const tl = {
    bucket: "1h" as const, bucketMs: H, start, resetAt: start + 86_400_000, count: 24, at: start + 19 * H + 10 * 60_000,
    series: [
      { key: "doRowsWritten", product: "do" as const, label: "DO 行写入", unit: "行", kind: "sum" as const, limit: 100_000, points: pts([100, 2_452, 1_867, 9_999]) },
      { key: "doRowsRead", product: "do" as const, label: "DO 行读取", unit: "行", kind: "sum" as const, limit: 5_000_000, points: pts([69_638, 108_933, 63_753, 1]) },
      { key: "doRequests", product: "do" as const, label: "DO 请求", unit: "次", kind: "sum" as const, limit: 100_000, points: pts([10, 300, 200, 5]) },
      { key: "doDuration", product: "do" as const, label: "DO 时长", unit: "GB-s", kind: "sum" as const, limit: 13_000, unavailable: "查不到" },
    ],
  };
  // 结算到 03:00: 0, 1, 2 三个小时; 第 3 小时 (9,999) 未结算不算
  const cover = { hourly: [{ at: start + H, lost: { r: 900, w: 120 } }], lost: { r: 118_724, w: 7_184 }, outside: { r: 10, w: 2_204 } };
  const f = fullLoadOf(tl as never, start + 3 * H, cover as never);
  assert.equal(f.hours, 3);
  assert.equal(f.settledTo, start + 3 * H);
  const w = f.items.find((x) => x.key === "rowsWritten")!;
  assert.deepEqual([w.peak, w.peakAt, w.full, w.red, w.gap, w.lost], [2_452, start + H, 58_848, 10_000, 48_848, 120]);
  const r = f.items.find((x) => x.key === "rowsRead")!;
  assert.deepEqual([r.peak, r.full, r.red, r.gap, r.lost], [108_933, 2_614_392, 500_000, 2_114_392, 900]);
  const q = f.items.find((x) => x.key === "doRequests")!;
  assert.deepEqual([q.full, q.gap, q.lost], [7_200, -2_800, undefined]);
  assert.equal(f.items.find((x) => x.key === "doDuration")!.unavailable, "查不到");
  assert.equal(f.items.find((x) => x.key === "workerRequests")!.unavailable, "没有这项时段序列");
  assert.deepEqual([f.lost, f.outside], [{ r: 118_724, w: 7_184 }, { r: 10, w: 2_204 }]);
  // 还没有已结算小时: 峰值 0, 不编数
  const none = fullLoadOf(tl as never, start, undefined);
  assert.equal(none.hours, 0);
  assert.equal(none.items[0]!.peakAt, undefined);
});
