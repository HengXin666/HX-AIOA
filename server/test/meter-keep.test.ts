import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour } from "@hx-aioa/protocol";
import { KEEP_CAP_MS, KeepTally } from "../src/sql-meter-keep";

// #23241: 同一实例两次入口之间的空档 (DO 没回收, 照计时长) 记到空档前最后结束的入口名下, 按小时分, 上限 KEEP_CAP_MS
const H = 3_600_000;
const T = 100 * H;

test("空档记给空档前结束的入口; 有入口在跑时不算空档; 并发里后结束的那个算前一个", () => {
  const k = new KeepTally();
  k.enter(T);
  k.leave("a", T + 1_000);
  k.enter(T + 5_000); // 空档 4 秒记 a
  k.enter(T + 5_500); // b 还在跑, 不算
  k.leave("c", T + 6_000);
  k.leave("b", T + 7_000); // b 后结束
  k.enter(T + 9_000); // 空档 2 秒记 b
  k.leave("d", T + 9_100);
  const hours: Record<string, CfSqlHour> = {};
  k.into(hours);
  assert.deepEqual(hours[T]!.keep, { a: 4_000, b: 2_000 });
  assert.equal(hours[T]!.keepMs, 6_000);
  k.into(hours);
  assert.equal(hours[T]!.keepMs, 6_000, "并完清零, 不重复记");
});

test("跨整点的空档按小时拆; 超过上限的只算到上限; 新实例 (新对象) 不接上一个的空档", () => {
  const k = new KeepTally();
  k.enter(T + H - 2_000);
  k.leave("x", T + H - 1_000);
  k.enter(T + H + 3_000);
  k.leave("y", T + H + 3_100);
  k.enter(T + H + 3_100 + KEEP_CAP_MS + 60_000);
  k.leave("z", T + 2 * H - 1);
  const hours: Record<string, CfSqlHour> = {};
  k.into(hours);
  assert.equal(hours[T]!.keep!.x, 1_000);
  assert.equal(hours[T + H]!.keep!.x, 3_000);
  assert.equal(hours[T + H]!.keep!.y, KEEP_CAP_MS);
  const fresh = new KeepTally();
  fresh.enter(T + 3 * H);
  const h2: Record<string, CfSqlHour> = {};
  fresh.into(h2);
  assert.deepEqual(h2, {}, "冷唤醒的第一个入口前没有空档");
});

test("小时桶合并带上续命 (主 Hub 与别的实例相加), 报表不丢", async () => {
  const { mergeHours } = await import("../src/ctx/cf-cover");
  const base = { wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] };
  const out = mergeHours([{ at: T, ...base, keep: { a: 1_000 }, keepMs: 1_000 }], [{ at: T, ...base, keep: { a: 500, b: 200 }, keepMs: 700 }]);
  assert.deepEqual(out[0]!.keep, { a: 1_500, b: 200 });
  assert.equal(out[0]!.keepMs, 1_700);
});
