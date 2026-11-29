import assert from "node:assert/strict";
import { test } from "node:test";
import { CF_BUDGET, judge } from "../src/cf-budget";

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
