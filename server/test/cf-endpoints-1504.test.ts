import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlHour, CfSqlReport } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import { archiveCore, archiveMeter, archivePlan, epHourOf, hourKey, NS_CF_METER } from "../src/cf-meter-archive";
import { endpointsCore, mergeHours, redLines, topStmts } from "../src/cf-endpoints";
import { fakeVps } from "./vps-fake";

// #1504: 计量小时桶按入口归档到 VPS (幂等覆盖, 留 30 天), 按接口读今天内存 + VPS 历史, VPS 不在线只回今天
const H = 3_600_000;
const DAY = 86_400_000;
const D0 = Date.UTC(2026, 11, 25);
const NOW = D0 + 10 * H + 10 * 60_000;
const POST = "POST /api/v1/messages";
const SEND = "ws send";

function hour(at: number, w: number): CfSqlHour {
  return {
    at,
    wakes: 1,
    rowsRead: 30,
    rowsWritten: w,
    entries: { [POST]: 3, [SEND]: 2 },
    rows: [
      { entry: POST, stmt: "INSERT INTO ev", n: 3, r: 10, w },
      { entry: SEND, stmt: "SELECT ev", n: 2, r: 20, w: 0 },
    ],
    rest: { [POST]: { n: 1, r: 5, w: 1, stmt: "x", sr: 5, sw: 1 } },
    act: { [POST]: { ms: 400, c: 1, e: at + 1 }, [SEND]: { ms: 100, c: 0, e: at + 2 } },
  };
}

function coreWith(hours: CfSqlHour[]) {
  const rep: CfSqlReport = {
    day: "2026-12-25",
    since: D0,
    at: NOW,
    wakes: 4,
    entries: { [POST]: 30, [SEND]: 20 },
    rowsRead: 0,
    rowsWritten: 0,
    rows: hours.flatMap((h) => h.rows),
    byEntry: { [POST]: { n: 30, r: 150, w: 90 }, [SEND]: { n: 20, r: 200, w: 0 } },
    hours,
  };
  const seen: boolean[] = [];
  const meter = { report: async (_now: number, _prev: boolean, s: boolean) => (seen.push(s), rep) };
  const core = { users: { ownerId: () => "owner" }, meter } as unknown as Core;
  const vps = fakeVps(() => NOW);
  vps.attach(core);
  return { core, vps, seen };
}

test("小时桶按入口合计: 次数, 行读写含溢出, 活跃毫秒与冷唤醒; 不带语句", () => {
  const h = epHourOf(hour(D0, 7));
  assert.deepEqual(h, { at: D0, e: { [POST]: { n: 3, r: 15, w: 8, ms: 400, c: 1 }, [SEND]: { n: 2, r: 20, w: 0, ms: 100, c: 0 } } });
});

test("归档计划: 只交收完的最近 3 小时; UTC 0 点后第一轮交满 26 小时并删 30 天前", () => {
  const hours = [6, 7, 8, 9, 10].map((i) => hour(D0 + i * H, 1));
  assert.deepEqual(archivePlan(hours, NOW).hours.map((h) => (h.at - D0) / H), [7, 8, 9]);
  assert.deepEqual(archivePlan(hours, NOW).prune, []);
  const early = D0 + DAY + 5 * 60_000;
  const daily = archivePlan(hours, early);
  assert.equal(daily.hours.length, 5);
  assert.deepEqual(daily.prune, ["2026-11-26", "2026-11-25"]);
});

test("归档: 每小时一条, 键按小时起点, 重复归档只覆盖不重复; 读计量不读跨天记录", async () => {
  const { core, vps, seen } = coreWith([7, 8, 9].map((i) => hour(D0 + i * H, 2)));
  assert.deepEqual(await archiveMeter(core, NOW), { n: 3, pruned: 0 });
  assert.deepEqual(await archiveMeter(core, NOW), { n: 3, pruned: 0 });
  const rows = vps.rows(NS_CF_METER);
  assert.equal(rows.length, 3);
  assert.equal(rows[0]!.key, hourKey(D0 + 7 * H));
  assert.deepEqual(rows[0]!.value, { at: D0 + 7 * H, arc: NOW, e: epHourOf(hour(D0 + 7 * H, 2)).e });
  assert.ok(seen.every((s) => s === false));
});

test("归档: 删整天按段删; VPS 不在时跳过不抛", async () => {
  const { core, vps } = coreWith([]);
  await archiveCore(core, { now: NOW, hours: [epHourOf(hour(D0 - 30 * DAY, 1))], prune: [] });
  assert.equal(vps.rows(NS_CF_METER).length, 1);
  assert.deepEqual(await archiveCore(core, { now: NOW, hours: [], prune: ["2026-11-25"] }), { n: 0, pruned: 1 });
  vps.state.down = true;
  const r = await archiveCore(core, { now: NOW, hours: [epHourOf(hour(D0, 1))], prune: [] });
  assert.equal(r.n, 0);
  assert.match(r.skip ?? "", /VPS/);
});

test("按接口: 今天读内存, 近 7 天并上 VPS 归档 (同一小时内存优先), 带红线与最后归档时刻", async () => {
  const { core } = coreWith([hour(D0 - 2 * H, 50), hour(D0 + 8 * H, 4)]);
  await archiveCore(core, { now: NOW - H, hours: [epHourOf(hour(D0 - 3 * DAY, 9)), epHourOf(hour(D0 + 8 * H, 999))], prune: [] });
  const week = (await endpointsCore(core, { days: 7, now: NOW })).report;
  assert.deepEqual(week.vps, { on: true, archivedAt: NOW - H });
  assert.deepEqual(week.hours.map((h) => h.at), [D0 - 3 * DAY, D0 - 2 * H, D0 + 8 * H]);
  assert.equal(week.hours[2]!.e[POST]!.w, 5);
  assert.deepEqual(week.today[POST], { n: 30, r: 150, w: 90, ms: 400, c: 1 });
  assert.equal(week.red.rowsWritten, 10_000);
  assert.equal(week.red.workerRequests, 10_000);
  const day = (await endpointsCore(core, { days: 1, now: NOW })).report;
  assert.deepEqual(day.hours.map((h) => h.at), [D0 + 8 * H]);
  assert.equal(day.stmts[POST]![0]!.stmt, "INSERT INTO ev");
});

test("按接口: VPS 不在线只回今天并写原因, 不抛", async () => {
  const { core, vps } = coreWith([hour(D0 - 2 * H, 50), hour(D0 + 8 * H, 4)]);
  vps.state.down = true;
  const r = (await endpointsCore(core, { days: 7, now: NOW })).report;
  assert.equal(r.vps.on, false);
  assert.match(r.vps.on ? "" : r.vps.reason, /VPS/);
  assert.deepEqual(r.hours.map((h) => h.at), [D0 + 8 * H]);
});

test("合并与语句: 窗口外的丢掉; 语句按读 + 50 × 写排, 每入口封顶", () => {
  assert.deepEqual(mergeHours([], [{ at: 1, arc: 1, e: {} }, { at: 5, arc: 1, e: {} }], 2).map((h) => h.at), [5]);
  const rows = [
    { entry: POST, stmt: "a", n: 1, r: 100, w: 0 },
    { entry: POST, stmt: "b", n: 1, r: 0, w: 3 },
  ];
  assert.deepEqual(topStmts(rows, 1)[POST]!.map((s) => s.stmt), ["b"]);
  assert.equal(redLines().rowsRead, 500_000);
});
