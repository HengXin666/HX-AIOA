import type { CfEndpoints, CfEpCell, CfEpHour, CfUsage } from "@hx-aioa/protocol";
import { barsOf, billedOf, fullOf, fullTotal, kindOf, rank, redTone, summaryOf, valueOf } from "./cf-endpoints-model";

// CF 额度页按接口 (#1504) 的排行, 满载估算与未计量自测: node --import tsx src/ui/resources/cf-endpoints.check.ts (不进应用包)
let passed = 0;
function eq(got: unknown, want: unknown): void {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`失败: 得到 ${a}, 应为 ${b}`);
  passed++;
}
const H = 3_600_000;
const D0 = Date.UTC(2026, 11, 25);
const POST = "POST /api/v1/messages";
const SEND = "ws send";
const CRON = "cron halfHourly";
const c = (n: number, r: number, w: number, ms = 0): CfEpCell => ({ n, r, w, ms, c: 0 });

eq(kindOf(POST), "http");
eq(kindOf("GET /api/v1/stream · 安卓"), "http");
eq(kindOf(SEND), "ws");
eq(kindOf(CRON), "sched");
eq(kindOf("alarm"), "sched");
eq(kindOf("init"), "init");

// 维度取值: DO 时长 = 活跃秒 × 0.125; Worker 请求只数 HTTP
eq(valueOf(c(3, 10, 2, 8000), "doDuration", POST), 1);
eq(valueOf(c(3, 10, 2), "workerRequests", POST), 3);
eq(valueOf(c(3, 10, 2), "workerRequests", SEND), 0);
eq(valueOf(c(3, 10, 2), "doRequests", SEND), 3);

// 满载: 最忙一小时 × 24; 空闲小时不拉低
const hours: CfEpHour[] = [
  { at: D0 + 1 * H, e: { [POST]: c(1, 0, 100), [SEND]: c(1, 0, 10) } },
  { at: D0 + 2 * H, e: { [POST]: c(1, 0, 20), [SEND]: c(1, 0, 60) } },
  { at: D0 + 3 * H, e: {} },
  { at: D0 + 4 * H, e: {} },
];
eq(fullOf(hours, "rowsWritten", POST), 2400);
eq(fullOf(hours.slice(0, 2), "rowsWritten", POST), fullOf(hours, "rowsWritten", POST));
eq(fullTotal(hours, "rowsWritten"), 110 * 24);

const ep: CfEndpoints = {
  day: "2026-12-25",
  at: D0 + 5 * H,
  since: D0,
  days: 1,
  today: { [POST]: c(2, 0, 120), [SEND]: c(2, 0, 70), [CRON]: c(10, 5, 0) },
  stmts: {},
  hours,
  red: { rowsWritten: 10_000 },
  vps: { on: true },
};
const usage: CfUsage = { configured: true, doScripts: { total: 0, self: 0, script: "hx-aioa", hub: 0, watcher: 0, selfOther: 0, warden: 0, other: 0, others: [] }, items: [{ key: "rowsWritten", label: "行写入", used: 900, limit: 100_000, unit: "行", by: [{ name: "hx-aioa", used: 250 }, { name: "别的", used: 650 }] }] };

// 未计量 = 本部署账单 - 计量合计, 不小于 0; 没有拆分取总量; 没有账单没有未计量
eq(billedOf(usage, "rowsWritten"), 250);
eq(billedOf({ configured: true, items: [{ key: "rowsRead", label: "", used: 7, limit: 1, unit: "" }] }, "rowsRead"), 7);
eq(billedOf(null, "rowsWritten"), undefined);
const r = rank(ep, "rowsWritten", usage);
eq(r.rows.map((x) => x.entry), [POST, SEND]);
eq(r.metered, 190);
eq(r.unmetered, 60);
eq(r.metered + (r.unmetered ?? 0), 250);
eq(r.rows[0]!.full, 2400);
eq(r.rows[0]!.share, 120 / 250);
eq(rank(ep, "rowsWritten", { configured: true, items: [{ key: "rowsWritten", label: "", used: 100, limit: 1, unit: "" }] }).unmetered, 0);
// 前 n 行之后进 rest
eq(rank(ep, "doRequests", null, 1).rest.map((x) => x.entry), [POST, SEND]);
// 近 7 天按满载排
eq(rank({ ...ep, days: 7 }, "rowsWritten", null).rows.map((x) => x.entry), [POST, SEND]);
eq(rank({ ...ep, days: 7, hours: [{ at: D0 - 30 * H, e: { [SEND]: c(1, 0, 900) } }, ...hours] }, "rowsWritten", null).rows[0]!.entry, SEND);

eq(summaryOf(r, "zh-CN"), `今天行写最多的是 ${POST}, 占 48.0%; 满载估算全天 2,640 行, 是红线的 26.4%`);
eq(summaryOf(rank(ep, "doDuration", null), "zh-CN").startsWith("今天还没有 DO 时长计量"), true);
eq(redTone(5000, 10_000), "warning");
eq(redTone(12_000, 10_000), "danger");
eq(redTone(1, undefined), "muted");

// 展开的柱: 今天按小时 24 格, 满载线 = 最忙一小时; 近 7 天按天, 满载线 = 最忙一小时 × 24
const b = barsOf(ep, "rowsWritten", POST);
eq([b.values.length, b.values[1], b.values[2], b.line, b.step], [24, 100, 20, 100, "hour"]);
const w = barsOf({ ...ep, days: 7 }, "rowsWritten", POST);
eq([w.values.length, w.values[6], w.line, w.step, w.at[6]], [7, 120, 2400, "day", D0]);

console.log(`cf-endpoints.check: ${passed} 项通过`);
