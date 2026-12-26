import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour } from "@hx-aioa/protocol";
import { HOLD_IDLE, HoldTally } from "../src/sql-meter-hold";
import { KeepTally } from "../src/sql-meter-keep";

// #1789: 入口之间的空档按当时挂着的定时器 / 出站 I/O 拆, 没有挂起的记 idle
const T = 100 * 3_600_000;

function clock() {
  let t = T;
  return { now: () => t, at: (x: number) => (t = T + x) };
}

test("空档按持有者拆: 重叠时记给先开始的, 没挂起的记 idle", () => {
  const c = clock();
  const h = new HoldTally(c.now);
  c.at(1_000);
  const a = h.open("fetch:gw");
  c.at(2_000);
  const b = h.open("timer:armFallback");
  c.at(3_000);
  h.close(a);
  c.at(3_500);
  h.close(b);
  const parts = h.split(T + 500, T + 5_000).map((s) => [s.label, s.t1 - s.t0]);
  assert.deepEqual(parts, [
    [HOLD_IDLE, 500],
    ["fetch:gw", 2_000],
    ["timer:armFallback", 500],
    [HOLD_IDLE, 1_500],
  ]);
});

test("还没结束的挂起算到空档末尾; 早于空档结束的记录丢掉不重复算", () => {
  const c = clock();
  const h = new HoldTally(c.now);
  c.at(0);
  h.close(h.open("timer:old"));
  c.at(100);
  const x = h.open("timer:old");
  c.at(200);
  h.close(x);
  h.open("fetch:vps");
  assert.deepEqual(
    h.split(T + 1_000, T + 4_000).map((s) => [s.label, s.t1 - s.t0]),
    [["fetch:vps", 3_000]],
  );
});

test("续命小时桶带上持有者, 合计等于续命", () => {
  const c = clock();
  const h = new HoldTally(c.now);
  const k = new KeepTally(h);
  k.enter(T);
  k.leave("a", T + 1_000);
  c.at(1_000);
  const id = h.open("计量落边缘缓存");
  c.at(1_300);
  h.close(id);
  k.enter(T + 5_000);
  const hours: Record<string, CfSqlHour> = {};
  k.into(hours);
  assert.deepEqual(hours[T]!.hold, { 计量落边缘缓存: 300, [HOLD_IDLE]: 3_700 });
  assert.equal(hours[T]!.keepMs, 4_000);
});
