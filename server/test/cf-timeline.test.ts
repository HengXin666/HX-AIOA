import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTimeline } from "../src/api-cf-timeline";
import { busiestRate, cumulate, frameOf, levelBuckets, project, sumBuckets } from "../src/cf-timeline";

const DAY = Date.UTC(2026, 11, 1);
const H = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

test("时段: 1h 一天 24 桶, 30m 48 桶, elapsed 含当前桶, 重置在明天 UTC 0 点", () => {
  const f = frameOf("1h", DAY + 5 * H + 10 * 60_000);
  assert.equal(f.count, 24);
  assert.equal(f.elapsed, 6);
  assert.equal(f.resetAt, DAY + 24 * H);
  assert.equal(frameOf("30m", DAY + 5 * H + 40 * 60_000).elapsed, 12);
  assert.equal(frameOf("30m", DAY).count, 48);
});

test("时段: 15 分钟的行合进 30 分钟桶, 昨天与未来的行丢掉", () => {
  const f = frameOf("30m", DAY + H + 1);
  const rows = [
    { t: iso(DAY), v: 1 },
    { t: iso(DAY + 15 * 60_000), v: 2 },
    { t: iso(DAY + 30 * 60_000), v: 4 },
    { t: iso(DAY + H), v: 8 },
    { t: iso(DAY - 15 * 60_000), v: 100 },
    { t: iso(DAY + 2 * H), v: 100 },
  ];
  assert.deepEqual(sumBuckets(rows, f), [3, 4, 8]);
  assert.deepEqual(cumulate([3, 4, 8]), [3, 7, 15]);
});

test("存量: 每个库取桶内最大值, 空桶沿用上一桶, 各库相加", () => {
  const f = frameOf("1h", DAY + 2 * H + 1);
  const rows = [
    { t: iso(DAY), v: 10, id: "a" },
    { t: iso(DAY), v: 12, id: "a" },
    { t: iso(DAY + 2 * H), v: 20, id: "a" },
    { t: iso(DAY + H), v: 5, id: "b" },
  ];
  assert.deepEqual(levelBuckets(rows, f), [17, 17, 25]);
});

test("推算: 按今天最忙一小时的速度推到日末 (满载), 预计在哪一刻超额", () => {
  // 早上 0-5 点没量, 之后每小时 10000, 现在 10:00 整 (第 10 桶刚开始)
  const f = frameOf("1h", DAY + 10 * H);
  const points = Array.from({ length: f.elapsed }, (_, i) => (i >= 5 && i < 10 ? 10_000 : 0));
  const cum = cumulate(points);
  const { projection, projected } = project(points, cum, f, 100_000);
  assert.equal(cum.at(-1), 50_000);
  assert.equal(projection.perHour, 10_000);
  assert.equal(projection.endOfDay, 50_000 + 14 * 10_000);
  assert.equal(projection.overAt, DAY + 15 * H);
  assert.equal(projection.over, undefined);
  assert.equal(projection.ratio, 1.9);
  assert.equal(projected.length, 24);
  assert.equal(projected[9], null);
  assert.equal(projected[10], 50_000);
  assert.equal(projected[23], 50_000 + 14 * 10_000);
});

test("推算: 满载口径, 忙过之后的空闲小时不拉低预计 (#1504)", () => {
  // 2 点那一小时 9000, 之后 3-9 点全空, 现在 10:30
  const f = frameOf("1h", DAY + 10 * H + H / 2);
  const points = Array.from({ length: f.elapsed }, (_, i) => (i === 2 ? 9_000 : 0));
  const { projection } = project(points, cumulate(points), f, 100_000);
  assert.equal(projection.perHour, 9_000);
  assert.equal(projection.endOfDay, 9_000 + 13.5 * 9_000);
  // 当前桶已有的量比收完的都多时取它; 只有当前桶时按已走的时长
  assert.equal(busiestRate([10, 50], frameOf("1h", DAY + H + 60_000)) * H, 50);
  assert.equal(busiestRate([30], frameOf("1h", DAY + H / 2)) * H, 60);
});

test("推算: 已超额时 overAt 是越线那一刻 (桶内插值), 不会超额时没有 overAt", () => {
  const f = frameOf("1h", DAY + 3 * H);
  const points = [40, 40, 40, 0];
  const over = project(points, cumulate(points), f, 100);
  assert.equal(over.projection.over, true);
  assert.equal(over.projection.overAt, DAY + 2 * H + H / 2);
  const calm = project([1, 1, 1, 0], cumulate([1, 1, 1, 0]), f, 1000);
  assert.equal(calm.projection.overAt, undefined);
  assert.ok(calm.projection.ratio! < 0.1);
});

test("数据集查不到: 只把它的序列标 unavailable, 其它照常", () => {
  const now = DAY + 2 * H + 1;
  const row = (t: number, val: Record<string, number>, dims: Record<string, string> = {}) => ({ dims: { datetimeHour: iso(t), ...dims }, val });
  const tl = buildTimeline("1h", now, {
    worker: [row(DAY, { requests: 5 }), row(DAY + H, { requests: 7 })],
    doInv: "查不到 durableObjectsInvocationsAdaptiveGroups: not authorized",
    doPer: [row(DAY, { duration: 1.5, rowsRead: 10, rowsWritten: 2 })],
    doSto: [],
    d1Ops: [row(DAY + H, { rowsRead: 3, rowsWritten: 1, readQueries: 2, writeQueries: 1 })],
    d1Sto: [row(DAY, { databaseSizeBytes: 100 }, { databaseId: "x" })],
  });
  const by = Object.fromEntries(tl.series.map((s) => [s.key, s]));
  assert.equal(tl.count, 24);
  assert.equal(tl.resetAt, DAY + 24 * H);
  assert.match(by.doRequests!.unavailable!, /not authorized/);
  assert.equal(by.doRequests!.points, undefined);
  assert.deepEqual(by.workerRequests!.cumulative, [5, 12, 12]);
  assert.equal(by.workerRequests!.limit, 100_000);
  assert.equal(by.doDuration!.total, 1.5);
  assert.deepEqual(by.d1Queries!.points, [0, 3, 0]);
  assert.equal(by.d1Queries!.limit, undefined);
  assert.equal(by.doStoredBytes!.kind, "level");
  assert.ok(by.doStoredBytes!.unavailable);
  assert.deepEqual(by.d1StoredBytes!.points, [100, 100, 100]);
  assert.deepEqual(new Set(tl.series.map((s) => s.product)), new Set(["do", "d1", "worker"]));
});

test("昨天同时段 (#1736, 口径 #2041): 昨天的桶进 prev; 总量不和昨天比, 归一成每次 DO 请求才比且请求量差不多; 超红线只写对红线的事实; 昨天没查到不带", () => {
  const now = DAY + 3 * H + 1;
  const row = (t: number, rowsWritten: number) => ({ dims: { datetimeHour: iso(t) }, val: { duration: 0, rowsRead: 0, rowsWritten } });
  // 红线 10 万 × 10% / 24 = 416.7 行每小时: 今天 0-2 时 500, 500, 100 (超 2 个), 昨天同时段 100, 500, 100 (超 1 个)
  const Y = DAY - 24 * H;
  const doPer = [row(Y, 100), row(Y + H, 500), row(Y + 2 * H, 100), row(Y + 5 * H, 9999), row(DAY, 500), row(DAY + H, 500), row(DAY + 2 * H, 100), row(DAY + 3 * H, 50)];
  const tl = buildTimeline("1h", now, { doPer });
  const w = tl.series.find((s) => s.key === "doRowsWritten")!;
  assert.equal(w.prev!.length, 24);
  assert.deepEqual(w.prev!.slice(0, 3), [100, 500, 100]);
  assert.equal(w.red, 10_000);
  // 没有 DO 请求当分母: 只写总量, 不和昨天比; 超红线只对固定红线写事实 (#2041)
  assert.equal(w.quant![0]!.text, "DO 行写入 00–03 时 1,100 行 (查不到 DO 请求当分母, 不归一); 总量随调度量变, 不和昨天比");
  assert.equal(w.quant![0]!.verdict, "none");
  assert.equal(w.quant![1]!.text, "超红线 (每小时 416.7 行) 的时段 2 / 3 个");
  // 有分母: 每次 DO 请求的行写入, 昨天同时段请求量差不多才比
  const inv = (t: number, requests: number) => ({ dims: { datetimeHour: iso(t) }, val: { requests } });
  const doInv = [inv(Y, 1000), inv(Y + H, 1000), inv(Y + 2 * H, 1000), inv(DAY, 1000), inv(DAY + H, 1000), inv(DAY + 2 * H, 1000)];
  const per = buildTimeline("1h", now, { doPer, doInv }).series.find((s) => s.key === "doRowsWritten")!;
  assert.equal(per.quant![0]!.text, "DO 行写入 00–03 时 0.37 行/次请求 (1,100 行 / 3,000 次 DO 请求), 昨天同时段 0.23 行/次请求 (700 行 / 3,000 次 DO 请求), 多 57.1%, 变差");
  assert.equal(per.quant![0]!.verdict, "bad");
  const busy = buildTimeline("1h", now, { doPer, doInv: doInv.map((r, i) => (i < 3 ? r : inv(Date.parse(r.dims.datetimeHour), 3000))) }).series.find((s) => s.key === "doRowsWritten")!;
  assert.match(busy.quant![0]!.text, /DO 请求量不同 \(9,000 对 3,000 次 DO 请求\), 不可比$/);
  assert.equal(busy.quant![0]!.verdict, "none");
  const wr = buildTimeline("1h", now, { worker: [inv(DAY, 5)] }).series.find((s) => s.key === "workerRequests")!;
  assert.deepEqual(wr.quant![0], { key: "workerRequests.span", text: "Worker 请求 00–03 时 5 次 (是最外层入口, 没有分母); 总量随调度量变, 不和昨天比", verdict: "none" });
  const solo = buildTimeline("1h", now, { doPer: doPer.filter((r) => Date.parse(r.dims.datetimeHour) >= DAY) });
  const s2 = solo.series.find((s) => s.key === "doRowsWritten")!;
  assert.equal(s2.prev, undefined);
  assert.equal(s2.quant![0]!.verdict, "none");
});
