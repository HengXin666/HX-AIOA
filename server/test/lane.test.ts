import assert from "node:assert/strict";
import { test } from "node:test";
import { bellCount, dataGroups, laneOf, type DataEntry, type Lane, type LaneMsg } from "@hx-aioa/protocol";

// 铃铛分道 (#270); 安卓 LaneTest 用同一张表
const CASES: [string, LaneMsg, Lane][] = [
  ["@我的会话行", { kind: "event", chat: true }, "collab"],
  ["成员在会话里 @我", { kind: "event", by: "u_a", chat: true }, "collab"],
  ["Agent 任务", { kind: "task" }, "collab"],
  ["成员发的 need_me 提醒", { kind: "event", by: "u_a" }, "collab"],
  ["推送源的告警", { kind: "event" }, "data"],
  ["推送源的指标", { kind: "metric" }, "data"],
  ["成员推的指标也是数据", { kind: "metric", by: "u_a" }, "data"],
  ["报告", { kind: "report" }, "data"],
];

test("laneOf 按来源与 kind 分道", () => {
  for (const [name, msg, lane] of CASES) assert.equal(laneOf(msg), lane, name);
});

const entry = (id: string, group: string, severity: DataEntry["severity"], ts: number): DataEntry => ({ id, group, severity, ts });

test("dataGroups 同一指标只留最新值, 严重的置顶, 按来源分组", () => {
  const groups = dataGroups([
    entry("nas|cpu", "nas", "normal", 1),
    entry("nas|cpu", "nas", "normal", 5),
    entry("nas|disk", "nas", "warning", 2),
    entry("ci|build", "GitHub", "normal", 9),
    entry("kuma|down", "Uptime Kuma", "critical", 3),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.group, g.items.map((e) => `${e.id}@${e.ts}`)]),
    [
      ["Uptime Kuma", ["kuma|down@3"]],
      ["nas", ["nas|disk@2", "nas|cpu@5"]],
      ["GitHub", ["ci|build@9"]],
    ],
  );
});

test("bellCount 只计协作数与没确认的 critical", () => {
  const data = [
    { severity: "critical" as const, acked: false },
    { severity: "critical" as const, acked: true },
    { severity: "warning" as const, acked: false },
    { severity: "info" as const, acked: false },
  ];
  assert.equal(bellCount(2, data), 3);
  assert.equal(bellCount(0, []), 0);
});
