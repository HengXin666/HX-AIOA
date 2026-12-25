// hxaioa ctx cf (#1106): 假服务端测 GET /ctx/cf, --prev 带 prev=1, 文字先列用量再列语句明细
import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CF, cfText } from "../src/ctx-cf.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const ME = { id: "ctx_ab12", name: "澈明", scope: { kind: "room", channel: "g1" }, perms: ["read", "send"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const SQL = { day: "2026-12-23", since: 1766448000000, at: 1766500000000, wakes: 288, entries: { init: 288, "GET /api/v1/ctx/listen": 40 }, rowsRead: 1500, rowsWritten: 20, rows: [
  { entry: "GET /api/v1/ctx/listen", stmt: "SELECT * FROM events WHERE seq > ?", n: 40, r: 1200, w: 0 },
  { entry: "init", stmt: "SELECT v FROM ctx_mark", n: 288, r: 300, w: 20 },
] };
const USAGE = { configured: true, at: 1766500000000, day: "2026-12-23", items: [{ key: "rowsRead", label: "行读取", used: 2_500_000, limit: 5_000_000, unit: "行", by: [{ name: "hx-aioa", used: 2_400_000 }] }] };

async function logged(handler) {
  const srv = await fakeServer((r) => (r.path === "/api/v1/ctx/me" ? { json: ME } : handler(r)));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("cfText: 用量带百分比与主要来源, 语句按读行数, --entry 过滤", () => {
  const t = cfText({ prev: false, usage: USAGE, sql: SQL });
  assert.match(t, /行读取 2,500,000 \/ 5,000,000 行 \(50\.0%\)  主要: hx-aioa 2,400,000/);
  assert.match(t, /唤醒 288 次, 读 1,500 行, 写 20 行/);
  assert.match(t, /读 1,200  写 0  ×40  GET \/api\/v1\/ctx\/listen \| SELECT \* FROM events/);
  const only = cfText({ prev: false, usage: USAGE, sql: SQL }, { entry: "init" });
  assert.doesNotMatch(only, /ctx\/listen \|/);
  assert.match(cfText({ prev: true, usage: { configured: false }, sql: SQL }), /服务端没配 CF 令牌/);
  assert.match(cfText({ prev: false, usageError: "HTTP 502", sql: SQL }), /查不到 \(HTTP 502\)/);
});

test("ctx cf 读 GET, --prev 带 prev=1, --json 原样", async () => {
  const { srv, dir } = await logged((r) => (r.path === PATH_CF ? { json: { prev: r.query.prev === "1", usage: USAGE, sql: SQL } } : undefined));
  try {
    const a = await run(dir, srv.base, ["ctx", "cf", "--top", "1"]);
    assert.equal(a.code, 0, a.stderr);
    assert.deepEqual(srv.reqs.at(-1).query, {});
    assert.match(a.stdout, /语句按读行数前 1 \(共 2 条\)/);
    const b = await run(dir, srv.base, ["ctx", "cf", "--prev", "--json"]);
    assert.equal(b.code, 0, b.stderr);
    assert.deepEqual(srv.reqs.at(-1).query, { prev: "1" });
    assert.equal(JSON.parse(b.stdout).prev, true);
    const c = await run(dir, srv.base, ["ctx", "cf", "--top", "0"]);
    assert.notEqual(c.code, 0);
  } finally {
    await srv.close();
  }
});

test("cfText (#1387): 同窗口覆盖率与盲区逐项, 对象带状态, 其他按入口拆, 恢复来源", () => {
  const since = Date.parse("2026-12-24T00:30:00Z");
  const cover = {
    read: 0.75, write: 0.8, billedRead: 12_000, billedWritten: 1_000, readAll: 0.18, writeAll: 0.7, billedReadAll: 49_000, billedWrittenAll: 1_100,
    window: { since, at: since + 3_600_000 }, outside: { r: 40_000, w: 0 }, unmetered: { r: 3_000, w: 300 }, lost: { r: 300, w: 30 }, hourly: [], perWake: { r: 120, w: 4 },
    objects: [
      { name: "主 Hub", status: "metered", rowsRead: 49_000, rowsWritten: 800, duration: 1, windowRead: 9_000, windowWritten: 800, meteredRead: 9_000, meteredWritten: 800 },
      { name: "子号 Hub x", status: "capped", rowsRead: 1_000, rowsWritten: 100, duration: 1, windowRead: 1_000, windowWritten: 100 },
    ],
  };
  const sql = { ...SQL, otherByEntry: [{ entry: "GET /a", r: 70, w: 1 }], restores: { edge: 3, store: 1, fresh: 1 }, gaps: [{ from: 1, to: 2 }] };
  const t = cfText({ prev: false, usage: USAGE, sql, cover });
  assert.match(t, /覆盖率 \(同窗口 2026-12-24 00:30 UTC 起\): 读 75\.0% 写 80\.0%  \(全天口径 读 18\.0% 写 70\.0%\)/);
  assert.match(t, /窗口外 \(计量起点前\) 读 40,000 写 0/);
  assert.match(t, /未计量对象 读 3,000 写 300/);
  assert.match(t, /回收丢段 读 300 写 30/);
  assert.match(t, /唤醒底噪 每次唤醒约 读 120 写 4/);
  assert.match(t, /子号 Hub x \[超上限未取\]: .*窗口内 读 1,000 写 100/);
  assert.match(t, /「其他」按入口: GET \/a 读 70 写 1/);
  assert.match(t, /恢复来源: 边缘 3 库 1 新起 1, 丢段 1 段/);
  // 老服务端: 没有 window 时照旧
  assert.match(cfText({ prev: false, usage: USAGE, sql: SQL, cover: { read: 0.5, write: 0.5, billedRead: 3000, billedWritten: 40, objects: [] } }), /覆盖率 \(计量 \/ 账单/);
});

test("cfText (#1394): window 带结算点与未结算, day 只给全天口径, pending 不报覆盖率", () => {
  const since = Date.parse("2026-12-25T00:30:00Z");
  const settledAt = Date.parse("2026-12-25T01:00:00Z");
  const base = { billedRead: 5_500, billedWritten: 350, readAll: 0.196, writeAll: 0.281, billedReadAll: 134_500, billedWrittenAll: 4_650, window: { since, at: since + 4_000_000 }, billAt: settledAt + 1_860_000, settledAt,
    outside: { r: 108_000, w: 3_400 }, unmetered: { r: 0, w: 0 }, lost: { r: 0, w: 0 }, unsettled: { meterRead: 21_259, meterWritten: 1_056, billRead: 21_000, billWritten: 900 }, hourly: [], objects: [] };
  const sql = { ...SQL, rowsRead: 26_621, rowsWritten: 1_356 };
  const w = cfText({ prev: false, sql, cover: { ...base, mode: "window", read: 0.9749, write: 0.857 } });
  assert.match(w, /覆盖率 \(同窗口 2026-12-25 00:30 UTC 起, 账单结算到 2026-12-25 01:00 UTC\): 读 97\.5% 写 85\.7%  \(全天口径 读 19\.6% 写 28\.1%\)/);
  assert.match(w, /已结算计量 读 5,362 写 300 \/ 窗口内账单 读 5,500 写 350/);
  assert.match(w, /窗口外 \(计量起点前\) 读 108,000 写 3,400/);
  assert.match(w, /未结算 \(账单滞后, 2026-12-25 01:00 UTC 之后\): 计量 读 21,259 写 1,056, 账单 读 21,000 写 900/);
  const d = cfText({ prev: false, sql, cover: { ...base, mode: "day", reason: "账单没有 15 分钟桶 (旧缓存或接口不给), 只有全天口径", read: 0.196, write: 0.281 } });
  assert.match(d, /覆盖率: 只有全天口径 读 19\.6% 写 28\.1% \(账单没有 15 分钟桶/);
  assert.doesNotMatch(d, /同窗口 2026/);
  const p = cfText({ prev: false, sql, cover: { ...base, mode: "pending", reason: "还没有已结算的整点 (计量 2026-12-25 01:00 UTC 起, 账单截至 2026-12-25 01:31 UTC)", read: 0, write: 0 } });
  assert.match(p, /覆盖率: 还没有已结算的整点/);
  assert.match(p, /未结算 \(账单滞后/);
  assert.doesNotMatch(p, /读 0\.0%/);
});

test("cfText (#1396): window 打解释率, 估算依据与逐小时盲区和大头; 没有 explain 不打", () => {
  const at = Date.parse("Fri 2026-12-25 1:00 AM UTC (UTC+00:00)");
  const rw = (r, w) => ({ r, w });
  const explain = { read: 0.95, write: 0.9, billed: rw(10_000, 500), metered: rw(8_000, 400), estimate: rw(1_500, 50), blind: rw(500, 50), unmetered: rw(300, 20), basis: "唤醒底噪按留一法估: 每小时用其他 2 个已结算小时的每唤醒残差率 × 本小时唤醒, 封顶到本小时残差",
    hours: [{ at, billed: rw(4_000, 200), metered: rw(3_000, 150), estimate: rw(800, 30), blind: rw(200, 20), top: [{ entry: "alarm", r: 2_000, w: 100 }, { entry: "init", r: 500, w: 0 }] }] };
  const cover = { mode: "window", read: 0.8, write: 0.8, billedRead: 10_000, billedWritten: 500, readAll: 0.5, writeAll: 0.5, billedReadAll: 20_000, billedWrittenAll: 1_000, window: { since: at, at: at + 7_200_000 }, billAt: at + 7_200_000, settledAt: at + 3_600_000,
    outside: rw(0, 0), unmetered: rw(300, 20), lost: rw(0, 0), unsettled: {}, hourly: [], objects: [] };
  const t = cfText({ prev: false, sql: SQL, cover: { ...cover, explain } });
  assert.match(t, /解释率 \(计量 \+ 估算\) 读 95\.0% 写 90\.0%: 估算 唤醒底噪 读 1,500 写 50; 剩余盲区 读 500 写 50 \(其中未计量对象 读 300 写 20\)/);
  assert.match(t, /估算依据: 唤醒底噪按留一法估/);
  assert.match(t, /  01:00 UTC 账单 读 4,000 写 200, 计量 读 3,000 写 150, 估算 读 800 写 30, 盲区 读 200 写 20; 大头 alarm 读 2,000 写 100, init 读 500 写 0/);
  assert.doesNotMatch(cfText({ prev: false, sql: SQL, cover }), /解释率/);
});
