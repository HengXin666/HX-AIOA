import assert from "node:assert/strict";
import { test } from "node:test";
import { CF_BUDGET, judge, weekly } from "../src/cf-budget";

test("预算: 超红线的项进 over, 比例按免费额度算", () => {
  const { items, over } = judge({ rowsRead: 600_000, rowsWritten: 4_000 });
  assert.deepEqual(over, ["rowsRead"]);
  const read = items.find((i) => i.key === "rowsRead")!;
  assert.equal(read.ratio, 0.12);
  assert.equal(read.red, CF_BUDGET.rowsRead!.red);
  assert.equal(items.find((i) => i.key === "rowsWritten")!.over, false);
});

test("预算: 没数据的项当 0, 不算超线", () => {
  const { over, items } = judge({});
  assert.deepEqual(over, []);
  assert.ok(items.every((i) => i.used === 0));
});

test("周报: 平均, 最高, 超线的天, 一周最费的入口", () => {
  const day = (d: string, read: number, top?: { entry: string; r: number; w: number; n: number }[]) => ({ day: d, at: 0, ...judge({ rowsRead: read }), ...(top ? { top } : {}) });
  const text = weekly([day("2026-11-29", 100_000, [{ entry: "cron halfHourly", r: 900, w: 9, n: 48 }]), day("2026-11-28", 900_000)]);
  assert.match(text, /2026-11-28 到 2026-11-29/);
  assert.match(text, /行读取: 平均 10\.0%, 最高 18\.0%, 超线 11-28/);
  assert.match(text, /有超线/);
  assert.match(text, /cron halfHourly 读 900 写 9/);
  assert.match(weekly([]), /还没有记录/);
});
