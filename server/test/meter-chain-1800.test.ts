import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour } from "@hx-aioa/protocol";
import { ChainTally, chainOf } from "../src/sql-meter-chain";

// #1800: 每个入口按 "区间 + 10 秒尾巴" 计费, 密集事件把空档链成整段; 边际可省 = 只被这一类覆盖的时间
const T = 100 * 3_600_000;
const sp = (entry: string, a: number, b: number) => ({ entry, t0: T + a, t1: T + b });

test("模型账单是区间加尾巴的并集, 空档按 2/10/30 秒分桶", () => {
  const c = chainOf([sp("a", 0, 1_000), sp("b", 3_000, 3_500), sp("a", 50_000, 50_100)]);
  // [0, 13.5s) 连成一段, [50s, 60.1s) 一段
  assert.equal(c.modelMs, 13_500 + 10_100);
  assert.deepEqual(c.gaps, [0, 1, 0, 1]);
});

test("边际可省只算独占的覆盖: 被别的入口链住的那段不算", () => {
  const c = chainOf([sp("push", 0, 100), sp("send", 4_000, 4_100), sp("push", 30_000, 30_100)]);
  // push 独占 [0, 4s) 与 [30s, 40.1s); send 独占 [10.1s, 14.1s)
  assert.equal(c.solo.get("push"), 4_000 + 10_100);
  assert.equal(c.solo.get("send"), 4_000);
  assert.equal(c.modelMs, 14_100 + 10_100);
});

test("并进小时桶按差额累加, 重算不重复计; 过了整点的小时算完就清", () => {
  const k = new ChainTally();
  const hours: Record<string, CfSqlHour> = {};
  k.add("a", T, T + 1_000);
  k.into(hours, T + 1_000);
  assert.equal(hours[T]!.chainMs, 11_000);
  k.add("a", T + 5_000, T + 6_000);
  k.into(hours, T + 2_000); // 一分钟内不重算
  assert.equal(hours[T]!.chainMs, 11_000);
  k.into(hours, T + 3_600_000 + 1);
  assert.equal(hours[T]!.chainMs, 16_000);
  assert.equal(hours[T]!.solo!.a, 16_000);
  assert.deepEqual(hours[T]!.gaps, [0, 1, 0, 0]);
  k.into(hours, T + 3_600_000 + 120_000);
  assert.equal(hours[T]!.chainMs, 16_000);
});
