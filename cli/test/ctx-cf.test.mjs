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
