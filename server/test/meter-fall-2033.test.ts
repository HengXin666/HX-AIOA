import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour } from "@hx-aioa/protocol";
import { WhoTally, mergeHourInto } from "../src/sql-meter-who";

// #2033: 读副本回落入口按谁记次数 (不论读没读行), 并进当前小时桶的 fall; 几个实例同一小时相加
const HOUR = 3_600_000;

test("#2033 回落入口按令牌记次数进小时桶; 不是回落的不记; 两个实例相加", () => {
  const t = new WhoTally();
  const at = 10 * HOUR;
  const e = "GET /api/v1/ctx/messages · 副本 · 回落 miss_dirty_tasks";
  t.ms({ who: "ctx:a", entry: e }, 3);
  t.ms({ who: "ctx:a", entry: e }, 0);
  t.ms({ who: "ctx:b", entry: e }, 5);
  t.ms({ who: "ctx:a", entry: "GET /api/v1/ctx/messages · 副本" }, 2);
  const hour: CfSqlHour = { at, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [] };
  t.into({}, { [at]: hour }, at + 10);
  assert.deepEqual(hour.fall, { [e]: { "ctx:a": 2, "ctx:b": 1 } });
  t.into({}, { [at]: hour }, at + 20);
  assert.deepEqual(hour.fall, { [e]: { "ctx:a": 2, "ctx:b": 1 } }, "并过就清空, 不重复记");
  const o: CfSqlHour = { at, wakes: 0, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [], fall: { [e]: { "ctx:a": 1 } } };
  mergeHourInto(o, hour);
  assert.deepEqual(o.fall, { [e]: { "ctx:a": 3, "ctx:b": 1 } });
});
