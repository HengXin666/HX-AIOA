// hxaioa ctx cf (#1106): 假服务端测 GET /ctx/cf, --prev 带 prev=1, 文字先列用量再列语句明细
import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CF, QUANT_MIN_DEN, QUANT_SAME_LOAD, alarmVerdict, cfText, perCall, when } from "../src/ctx-cf.mjs";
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

const H = 3_600_000;
const T0 = Date.UTC(2026, 11, 25);
const rw = (r, w) => ({ r, w });
const LEDGER = { day: rw(190_766, 5_000), outside: rw(76_977, 2_000), incomparable: rw(60_000, 1_500), comparable: rw(20_000, 800), unsettled: rw(29_825, 600), unmetered: rw(3_964, 100) };

test("cfText (#1387, #1399): 盲区逐项, 对象带状态与可比段, 其他按入口拆, 恢复来源; 老服务端不打全天口径", () => {
  const cover = {
    mode: "window", read: 0.75, write: 0.8, billedRead: 12_000, billedWritten: 1_000, ledger: LEDGER, comparableFrom: T0 + 2 * H, settledAt: T0 + 4 * H, billAt: T0 + 4 * H + 1_200_000,
    window: { since: T0 + 1_800_000, at: T0 + 4 * H + 1_800_000 }, outside: rw(40_000, 0), unmetered: rw(3_000, 300), lost: rw(300, 30), unsettled: {}, hourly: [], perWake: rw(120, 4),
    objects: [
      { name: "主 Hub", status: "metered", rowsRead: 49_000, rowsWritten: 800, duration: 1, windowRead: 9_000, windowWritten: 800, meteredRead: 9_000, meteredWritten: 800 },
      { name: "子号 Hub x", status: "capped", rowsRead: 1_000, rowsWritten: 100, duration: 1, windowRead: 1_000, windowWritten: 100 },
    ],
  };
  const sql = { ...SQL, otherByEntry: [{ entry: "GET /a", r: 70, w: 1 }], restores: { edge: 3, store: 1, fresh: 1 }, gaps: [{ from: 1, to: 2 }] };
  const t = cfText({ prev: false, usage: USAGE, sql, cover });
  assert.match(t, /回收丢段 读 300 写 30/);
  assert.match(t, /唤醒底噪 每次唤醒约 读 120 写 4/);
  assert.match(t, /子号 Hub x \[超上限未取\]: .*可比段 读 1,000 写 100/);
  assert.match(t, /「其他」按入口: GET \/a 读 70 写 1/);
  assert.match(t, /恢复来源: 边缘 3 库 1 新起 1, 丢段 1 段/);
  // 老服务端 (没有 mode): 它给的是全天口径, 不打百分比
  const old = cfText({ prev: false, sql: SQL, cover: { read: 0.5, write: 0.5, billedRead: 3000, billedWritten: 40, objects: [] } });
  assert.match(old, /服务端太旧/);
  assert.doesNotMatch(old, /50\.0%/);
});

test("cfText (#1399): 首行全天账本, 覆盖率只比修后可比段, 修前不可比单列, 不打全天口径", () => {
  const cover = { mode: "window", read: 0.9, write: 0.95, billedRead: 20_000, billedWritten: 800, ledger: LEDGER, comparableFrom: T0 + 2 * H, settledAt: T0 + 4 * H, billAt: T0 + 4 * H + 1_200_000,
    incomparable: { billed: rw(60_000, 1_500), metered: rw(30_000, 1_000), from: T0, to: T0 + 2 * H },
    window: { since: T0, at: T0 + 4 * H + 1_800_000 }, outside: rw(76_977, 2_000), unmetered: rw(0, 0), lost: rw(0, 0), unsettled: { meterRead: 9_000, meterWritten: 100, billRead: 29_825, billWritten: 600 }, hourly: [], objects: [] };
  const t = cfText({ prev: false, sql: SQL, cover });
  const lines = t.split("\n");
  const i = lines.findIndex((l) => l.startsWith("全天账单"));
  assert.equal(lines[i], "全天账单 读 190,766 写 5,000 = 窗口外 读 76,977 写 2,000 + 修前不可比 读 60,000 写 1,500 + 可比已结算 读 20,000 写 800 + 未结算 读 29,825 写 600 + 未计量对象 读 3,964 写 100");
  assert.equal(lines[i + 1], "覆盖率 (修后可比已结算 02:00–04:00 UTC, 2 小时): 读 90.0% 写 95.0%");
  assert.match(t, /  修前不可比 \(00:00–02:00 UTC\): 账单 读 60,000 写 1,500, 计量 读 30,000 写 1,000, 差额 读 30,000 写 500 \(修前丢数, 不进覆盖率\)/);
  assert.match(t, /未结算 \(账单滞后, 2026-12-25 04:00 UTC 之后\): 计量 读 9,000 写 100, 账单 读 29,825 写 600/);
  assert.doesNotMatch(t, /全天口径/);
  // 前一天结算到日末
  const p = cfText({ prev: true, sql: SQL, cover: { ...cover, incomparable: undefined, comparableFrom: T0, settledAt: T0 + 24 * H } });
  assert.match(p, /覆盖率 \(修后可比已结算 00:00–24:00 UTC, 24 小时\)/);
  assert.doesNotMatch(p, /修前不可比 \(/);
  assert.doesNotMatch(p, /未结算 \(账单滞后/);
});

test("cfText (#1394, #1399): day 只给全天账单, pending 打原因与不可比段, 都不打百分比", () => {
  const base = { billedRead: 0, billedWritten: 0, read: 0, write: 0, comparableFrom: T0 + 2 * H, settledAt: T0 + 2 * H, billAt: T0 + 2 * H + 1_200_000, window: { since: T0, at: T0 + 2 * H + 1_800_000 },
    outside: rw(0, 0), unmetered: rw(0, 0), lost: rw(0, 0), unsettled: { meterRead: 21_259, meterWritten: 1_056, billRead: 21_000, billWritten: 900 }, hourly: [], objects: [] };
  const d = cfText({ prev: false, sql: SQL, cover: { ...base, mode: "day", reason: "账单没有 15 分钟桶 (旧缓存或接口不给), 拆不出时段, 不报覆盖率", ledger: { day: rw(135_958, 4_829) } } });
  assert.match(d, /全天账单 读 135,958 写 4,829 \(账单没有 15 分钟桶/);
  assert.doesNotMatch(d, /%/);
  const reason = "已结算的整点都是修前小时 (2026-12-25 00:00–2026-12-25 02:00 UTC, 计量有回退丢数, 不可比), 还没有修后可比的已结算整点";
  const p = cfText({ prev: false, sql: SQL, cover: { ...base, mode: "pending", reason, ledger: LEDGER, incomparable: { billed: rw(60_000, 1_500), metered: rw(30_000, 1_000), from: T0, to: T0 + 2 * H } } });
  assert.match(p, /^全天账单 读 190,766/m);
  assert.match(p, /覆盖率: 已结算的整点都是修前小时/);
  assert.match(p, /修前不可比 \(00:00–02:00 UTC\)/);
  assert.match(p, /未结算 \(账单滞后/);
  assert.doesNotMatch(p, /读 0\.0%/);
});

test("cfText (#1396, #1399): window 打解释率, 估算依据, 按实例合计, 逐小时盲区, 大头与非主 Hub 实例; 没有 explain 不打", () => {
  const at = T0 + H;
  const parts = [{ name: "主 Hub", billed: rw(3_500, 180), metered: rw(3_000, 150) }, { name: "子号 Hub x", billed: rw(500, 20), metered: rw(0, 0) }];
  const explain = { read: 0.95, write: 0.9, billed: rw(10_000, 500), metered: rw(8_000, 400), estimate: rw(1_500, 50), blind: rw(500, 50), unmetered: rw(300, 20), basis: "唤醒底噪按留一法估: 每小时用其他 2 个已结算小时的每唤醒残差率 × 本小时唤醒, 封顶到本小时残差",
    parts, hours: [{ at, billed: rw(4_000, 200), metered: rw(3_000, 150), estimate: rw(800, 30), blind: rw(200, 20), top: [{ entry: "alarm", r: 2_000, w: 100 }, { entry: "init", r: 500, w: 0 }], parts }] };
  const cover = { mode: "window", read: 0.8, write: 0.8, billedRead: 10_000, billedWritten: 500, ledger: LEDGER, comparableFrom: at, settledAt: at + H, window: { since: at, at: at + 2 * H }, billAt: at + 2 * H,
    outside: rw(0, 0), unmetered: rw(300, 20), lost: rw(0, 0), unsettled: {}, hourly: [], objects: [] };
  const t = cfText({ prev: false, sql: SQL, cover: { ...cover, explain } });
  assert.match(t, /可比段计量 读 8,000 写 400 \/ 账单 读 10,000 写 500 \(其中未计量对象 读 300 写 20\)/);
  assert.match(t, /解释率 \(计量 \+ 估算\) 读 95\.0% 写 90\.0%: 估算 唤醒底噪 读 1,500 写 50; 剩余盲区 读 500 写 50 \(其中未计量对象 读 300 写 20\)/);
  assert.match(t, /估算依据: 唤醒底噪按留一法估/);
  assert.match(t, /按实例 \(可比已结算合计\): 子号 Hub x 账单 读 500 写 20 计量 读 0 写 0/);
  assert.match(t, /  01:00 UTC 账单 读 4,000 写 200, 计量 读 3,000 写 150, 估算 读 800 写 30, 盲区 读 200 写 20; 大头 alarm 读 2,000 写 100, init 读 500 写 0; 子号 Hub x 账单 读 500 写 20 计量 读 0 写 0$/m);
  assert.doesNotMatch(t, /主 Hub 账单/);
  assert.doesNotMatch(cfText({ prev: false, sql: SQL, cover }), /解释率/);
});

test("cfText (#1406): 每小时 DO 时长对账与前 5 个时长入口, 行写残差对闹钟", () => {
  const top = (entry, sec, cold) => ({ entry, sec, cold, gbs: sec * 0.125 });
  const hour = (at, settled) => ({ at, settled, billedGbs: 85, meteredGbs: 25, activeSec: 200, idleSec: 480, cold: 80, wakes: 80, idlePerCold: 6, alarmW: 20, alarmFires: 20, blindW: 20, top: [top("GET /api/v1/ping", 100, 60)] });
  const duration = { gb: 0.125, from: T0, to: T0 + 2 * H, billedGbs: 170, meteredGbs: 50, ratio: 50 / 170, idleSec: 960, cold: 160, idlePerCold: 6, unmeteredGbs: 3, hours: [hour(T0, true), hour(T0 + H, true), hour(T0 + 2 * H, false)],
    top: [top("GET /api/v1/ping", 300, 180), top("alarm cloud-agent", 240, 60), top("ws msg", 90, 0), top("rpc mailIn", 30, 0), top("cron halfHourly", 15, 0)], alarm: { w: 40, fires: 40, blindW: 40 } };
  const cover = { mode: "pending", reason: "x", ledger: LEDGER, comparableFrom: T0, settledAt: T0 + 2 * H, billAt: T0, window: { since: T0, at: T0 }, outside: rw(0, 0), unmetered: rw(0, 0), lost: rw(0, 0), unsettled: {}, hourly: [], objects: [], duration };
  const t = cfText({ prev: false, sql: SQL, cover });
  assert.match(t, /DO 时长对账 \(已结算 00:00–02:00 UTC, 按 0\.125 GB\): 账单 170\.0 GB-s, 计量活跃 50\.0 GB-s \(29\.4%\), 空转 960\.0 s, 冷唤醒 160 次, 每次唤醒空转约 6\.0 s; 未计量对象 3\.0 GB-s/);
  assert.match(t, /  00:00 UTC 账单 85\.0 GB-s 计量 25\.0 GB-s \(活跃 200\.0 s\) 冷唤醒 80 唤醒 80, 每次空转 6\.0 s; setAlarm 写 20 闹钟触发 20 行写残差 20; 大头 GET \/api\/v1\/ping 100\.0 s \(冷唤醒 60\)/);
  assert.match(t, /02:00 UTC \(未结算或不全\)/);
  assert.match(t, /时长入口前 5: GET \/api\/v1\/ping 300\.0 s 37\.5 GB-s 冷唤醒 180, alarm cloud-agent 240\.0 s 30\.0 GB-s 冷唤醒 60, ws msg 90\.0 s/);
  assert.match(t, /闹钟与行写残差 \(已结算可比小时\): setAlarm 写 40 行, 闹钟触发 40 次, 残差 40 行; 残差约等于闹钟触发次数/);
  assert.doesNotMatch(cfText({ prev: false, sql: SQL, cover: { ...cover, duration: undefined } }), /DO 时长对账/);
});

test("alarmVerdict (#1406): 残差是不是闹钟", () => {
  assert.match(alarmVerdict({ w: 10, fires: 10, blindW: 0 }), /没有残差/);
  assert.match(alarmVerdict({ w: 5, fires: 100, blindW: 95 }), /约等于闹钟触发次数/);
  assert.match(alarmVerdict({ w: 100, fires: 5, blindW: 95 }), /约等于 setAlarm 次数/);
  assert.match(alarmVerdict({ w: 10, fires: 20, blindW: 300 }), /最多解释残差的 10\.0%, 剩下 270 行不是闹钟/);
});

test("cfText (#1423 Q0): DO 请求按脚本, warden 单列不进小计, Hub 入口前十与账单减计量的差", () => {
  const doScripts = { total: 5_232, self: 3_900, script: "hx-aioa", hub: 3_000, watcher: 900, selfOther: 0, warden: 1_200, other: 132, others: [{ name: "temp-email", used: 132 }] };
  const usage = { ...USAGE, doScripts };
  const sql = { ...SQL, entries: { "POST /api/v1/hxoa/x/push": 1_400, alarm: 300, "[子号 Hub 澈] alarm": 100, "[HxoaWatcher] alarm": 700 } };
  const t = cfText({ prev: false, usage, sql });
  assert.match(t, /DO 请求按脚本 \(账单, 全账号 5,232\):/);
  assert.match(t, /hx-aioa 小计 3,900 = Hub 3,000 \+ HxoaWatcher 900\n/);
  assert.match(t, /warden-worker 1,200 \(单列, 不计入 hx-aioa 小计\)/);
  assert.match(t, /其他 132 \(temp-email 132\)/);
  assert.match(t, /Hub 入口次数前 3 \(计量, [^)]+\): POST \/api\/v1\/hxoa\/x\/push 1,400, alarm 300, \[子号 Hub 澈\] alarm 100/);
  assert.match(t, /账单 − 计量入口次数: Hub 3,000 − 1,800 = 1,200, HxoaWatcher 900 − 700 = 200/);
  assert.match(cfText({ prev: true, usage: USAGE, sql: SQL }), /前一天的用量没有按脚本拆分/);
});

test("cfText (#1493): 溢出按入口与最重语句 (当天与最新一小时), 计量自耗, 写涨的入口含溢出", () => {
  const at = Date.UTC(2026, 11, 24, 2);
  const hour = (a, rows, rest, w) => ({ at: a, wakes: 1, rowsRead: 1_000, rowsWritten: w, entries: {}, rows, ...(rest ? { rest } : {}) });
  const hours = [
    hour(at, [{ entry: "meter", stmt: "kv.put sql_meter", n: 1, r: 0, w: 1 }], { "ws save": { n: 1, r: 0, w: 5, stmt: "UPDATE a", sr: 0, sw: 5 } }, 50),
    hour(at + 3_600_000, [{ entry: "meter", stmt: "kv.get sql_meter", n: 1, r: 1, w: 0 }, { entry: "init", stmt: "s", n: 1, r: 9, w: 9 }], { "ws save": { n: 4, r: 3, w: 40, stmt: "INSERT INTO t VALUES (?)", plugin: "p1", sr: 1, sw: 30 }, "GET /c": { n: 2, r: 50, w: 1, stmt: "SELECT c", sr: 50, sw: 1 } }, 50),
  ];
  const sql = { ...SQL, hours, rest: { "ws save": { n: 9, r: 3, w: 300, stmt: "INSERT INTO t VALUES (?)", sr: 1, sw: 200 }, "GET /c": { n: 2, r: 50, w: 1, stmt: "SELECT c", sr: 50, sw: 1 } } };
  const t = cfText({ prev: false, sql });
  assert.match(t, /「其他」按入口与语句: ws save 读 3 写 300 \(最重 INSERT INTO t VALUES \(\?\) 写 200\), GET \/c 读 50 写 1 \(最重 SELECT c 写 1\)/);
  assert.match(t, /「其他」拆 \(最新一小时 03:00\): ws save 读 3 写 40 \(最重 INSERT INTO t VALUES \(\?\) \[p1\] 写 30\), GET \/c/);
  assert.match(t, /计量自耗 \(最近 2 小时\): 读 1 写 1, 占计量写 1\.0%/);
  // 只有两小时 (最新一小时没收完), 调用次数没记: 不归一, 不再写总量差
  assert.match(t, /每次调用的行写, 同一入口 03:00 对 02:00 UTC \(最新一小时没收完; 调用次数差 20% 以上不可比, 不到 20 次样本太少\):/);
  assert.match(t, /0 个入口能比, 每次调用的行写都没涨 5% 以上; 4 个没记到调用次数, 不归一 \(如 ws save\)/);
  assert.doesNotMatch(t, /写涨得多的入口|\+35/);
  // 没有 rest 的老服务端不打
  assert.doesNotMatch(cfText({ prev: false, sql: SQL }), /「其他」按入口与语句|「其他」拆/);
});

test("cfText (#1511): 满载推算五项对红线差额, lost 单列; 小时行带其他写占比与遗留; 计量峰值小时 × 24", () => {
  const at = Date.UTC(2026, 11, 24, 16);
  const full = {
    at: at + 3 * H + 600_000, settledTo: at + 3 * H, hours: 19,
    items: [
      { key: "rowsWritten", label: "DO 行写入", unit: "行", limit: 100_000, red: 10_000, peak: 2_452, peakAt: at + H, full: 58_848, gap: 48_848, lost: 120 },
      { key: "doRequests", label: "DO 请求", unit: "次", limit: 100_000, red: 10_000, peak: 300, peakAt: at, full: 7_200, gap: -2_800 },
      { key: "doDuration", label: "DO 时长", unit: "GB-s", limit: 13_000, red: 1_300, peak: 0, full: 0, gap: -1_300, unavailable: "查不到" },
    ],
    lost: rw(118_724, 7_184), outside: rw(10, 2_204),
  };
  const hour = (a, w, extra) => ({ at: a, wakes: 1, rowsRead: 100, rowsWritten: w, entries: {}, rows: [], ...extra });
  const hours = [
    hour(at, 1_380, { rows: [{ entry: "#1496 前遗留", stmt: "其他", n: 1, r: 0, w: 1_190 }] }),
    hour(at + H, 2_452),
    hour(at + 2 * H, 1_867, { rest: { 其他: { n: 3, r: 8, w: 40, stmt: "UPDATE y", sr: 1, sw: 20 }, hook: { n: 1, r: 1, w: 500, stmt: "INSERT", sr: 1, sw: 500 } } }),
    hour(at + 3 * H, 9_999),
  ];
  const t = cfText({ prev: false, usage: USAGE, full, sql: { ...SQL, hours } });
  assert.match(t, /满载推算 \(全账号, 已结算峰值小时 × 24, 红线 = 免费额度 10%; 已结算 19 小时, 到 19:00 UTC\):/);
  assert.match(t, /DO 行写入: 峰值 17:00 2,452 行\/h → 满载 58,848 行 \(58\.8%\), 红线 10,000 行, 超 48,848 行; 峰值小时里回收丢段 120 行不进任何入口/);
  assert.match(t, /DO 请求: 峰值 16:00 300 次\/h → 满载 7,200 次 \(7\.2%\), 红线 10,000 次, 余 2,800 次\n/);
  assert.match(t, /DO 时长: 查不到 \(查不到\)/);
  assert.match(t, /不进任何入口 \(已在账单里, 按入口相加会漏\): 回收丢段 lost 读 118,724 写 7,184, 计量起点前 outside 读 10 写 2,204/);
  assert.ok(t.indexOf("满载推算") < t.indexOf("SQL 计量"), "满载段在明细前");
  assert.match(t, /16:00 读 100 写 1,380 唤醒 1 #1496 前遗留 写 1,190/);
  assert.match(t, /18:00 读 100 写 1,867 唤醒 1 其他 写 40 \(2\.1%\)/);
  assert.match(t, /「其他」拆 \(最新一小时 18:00\): hook 读 1 写 500 \(最重 INSERT 写 500\), 其他 \(淘汰的轻入口\) 读 8 写 40/);
  assert.match(t, /计量峰值小时 \(12-24 17:00 UTC, 当天 3 个完整小时里\) 写 2,452 × 24 = 全天行写约 58,848 \(免费额度 58\.8%\)/);
  assert.match(cfText({ prev: false, fullError: "HTTP 502", sql: SQL }), /满载推算: 查不到 \(HTTP 502\)/);
  assert.match(cfText({ prev: false, full: { ...full, hours: 0 }, sql: SQL }), /还没有已结算的整点/);
});

test("跨天时刻带日期 (#2152): 满载峰值与逐小时行落在前一天写 MM-DD HH:MM, 同天仍写 HH:MM", () => {
  const H = 3_600_000;
  const day = Date.UTC(2026, 11, 27);
  assert.equal(when(day - H, day + 14 * H), "12-26 23:00");
  assert.equal(when(day + 13 * H, day + 14 * H), "13:00");
  const item = (peakAt) => ({ key: "rowsWritten", label: "DO 行写入", unit: "行", limit: 100_000, red: 10_000, peak: 7_230, peakAt, full: 173_520, gap: 163_520 });
  const t = cfText({ prev: false, full: { at: day + 2 * H, settledTo: day + 2 * H, hours: 3, items: [item(day - H)] } });
  assert.match(t, /DO 行写入: 峰值 12-26 23:00 7,230 行\/h/);
  const t2 = cfText({ prev: false, full: { at: day + 2 * H, settledTo: day + 2 * H, hours: 3, items: [item(day + H)] } });
  assert.match(t2, /DO 行写入: 峰值 01:00 7,230 行\/h/);
});

test("按令牌 / Agent (#1519): 按满载 (最忙一小时 x 24) 排, 带名字与主要入口, 系统单列", () => {
  const byWho = {
    "ctx:ctx_a": { name: "小茉", n: 30, r: 900, w: 2, ms: 1200, top: [{ entry: "GET /api/v1/ctx/rooms/{room}/messages", r: 800, w: 0 }] },
    "key:k_b": { name: "巡群", n: 5, r: 1000, w: 0, ms: 0, top: [] },
    "": { n: 288, r: 100, w: 18, ms: 0, top: [] },
  };
  const hours = [
    { at: 1, wakes: 1, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [], who: { "ctx:ctx_a": { r: 100, w: 0 }, "key:k_b": { r: 10, w: 0 } } },
    { at: 2, wakes: 1, rowsRead: 0, rowsWritten: 0, entries: {}, rows: [], who: { "ctx:ctx_a": { r: 50, w: 1 } } },
  ];
  const t = cfText({ prev: false, sql: { ...SQL, byWho, hours } });
  const lines = t.split("\n");
  const i = lines.findIndex((l) => l.startsWith("按令牌 / Agent"));
  assert.ok(i > 0);
  assert.match(lines[i], /今天合计读 2,000 行/);
  assert.match(lines[i + 1], /满载读 2,400 写 24  今天读 900 写 2 ×30 耗时 1,200 ms  ctx:ctx_a 小茉  主要: GET \/api\/v1\/ctx\/rooms\/\{room\}\/messages 读 800/);
  assert.match(lines[i + 2], /满载读 240 .* key:k_b 巡群/);
  assert.match(lines[i + 3], /系统$/);
  assert.doesNotMatch(cfText({ prev: false, sql: SQL }), /按令牌/);
});

test("「系统」剩多少与原因 (#1639): 占比按今天合计读, 每个入口写为什么归不到令牌", () => {
  const byWho = {
    "ctx:ctx_a": { name: "衡钰", n: 3, r: 750, w: 0, ms: 0, top: [] },
    "": { n: 9, r: 250, w: 4, ms: 0, top: [{ entry: "init", r: 200, w: 0 }, { entry: "meter", r: 30, w: 4 }, { entry: "GET /x", r: 20, w: 0 }] },
  };
  const lines = cfText({ prev: false, sql: { ...SQL, byWho, hours: [] } }).split("\n");
  const s = lines.find((l) => l.includes("「系统」剩"));
  assert.match(s, /「系统」剩 读 250 写 4, 占今天读 25\.0%/);
  assert.match(s, /init 读 200 \(冷启动载入共享状态, 谁唤醒都要读\)/);
  assert.match(s, /meter 读 30 写 4 \(计量自身落库\)/);
  assert.match(s, /GET \/x 读 20 \(鉴权前或无主请求\)/);
});

test("cfText (#2041 第二刀): 每入口每次调用的行写, 分子分母同屏, 调用次数差得多不可比, 太少不下结论", () => {
  const at = Date.UTC(2026, 11, 27, 6);
  const H = 3_600_000;
  const row = (entry, w) => ({ entry, stmt: "s", n: 1, r: 0, w });
  const hour = (a, rows, entries) => ({ at: a, wakes: 1, rowsRead: 0, rowsWritten: rows.reduce((n, r) => n + r.w, 0), entries, rows });
  const hours = [
    hour(at, [row("ws save", 200), row("alarm", 50), row("GET /c", 10), row("init", 30)], { "ws save": 100, alarm: 100, "GET /c": 5, init: 30 }),
    hour(at + H, [row("ws save", 300), row("alarm", 40), row("GET /c", 30), row("init", 90)], { "ws save": 100, alarm: 50, "GET /c": 6, init: 30 }),
    hour(at + 2 * H, [row("ws save", 999)], { "ws save": 3 }),
  ];
  const t = cfText({ prev: false, sql: { ...SQL, hours } });
  assert.match(t, /每次调用的行写, 同一入口 07:00 对 06:00 UTC \(最近两个完整小时;/);
  assert.match(t, /init 3 行写\/次 \(90 行写 \/ 30 次调用\), 06:00 1 行写\/次 \(30 行写 \/ 30 次调用\), 多 200\.0%, 变差/);
  assert.match(t, /ws save 3 行写\/次 \(300 行写 \/ 100 次调用\), 06:00 2 行写\/次 \(200 行写 \/ 100 次调用\), 多 50\.0%, 变差/);
  assert.match(t, /2 个入口能比, 每次调用写涨 5% 以上的前 2 个在上面; 1 个调用次数不同, 不可比 \(如 alarm 50 对 100 次调用\); 1 个样本太少, 不下结论 \(如 GET \/c 6 对 5 次调用\)/);
  // 没收完的那一小时 (ws save 999 行写 / 3 次) 不进对照
  assert.doesNotMatch(t, /999 行写/);
});

test("cfText (#2151): 计量窗口跨 UTC 零点时, 峰值只取当天完整小时并写日期, 跨天对照两边带日期", () => {
  const H = 3_600_000;
  const at = Date.UTC(2026, 11, 26, 22);
  const row = (entry, w) => ({ entry, stmt: "s", n: 1, r: 0, w });
  const hour = (a, w, n) => ({ at: a, wakes: 1, rowsRead: 0, rowsWritten: w, entries: { "ws save": n }, rows: [row("ws save", w)] });
  // 12-26 23:00 写最多 (前一天), 12-27 00:00 / 01:00 完整, 02:00 还在走
  const hours = [hour(at, 100, 50), hour(at + H, 7_230, 50), hour(at + 2 * H, 1_296, 50), hour(at + 3 * H, 2_394, 50), hour(at + 4 * H, 9_999, 3)];
  const t = cfText({ prev: false, sql: { ...SQL, hours } });
  assert.match(t, /计量峰值小时 \(12-27 01:00 UTC, 当天 2 个完整小时里\) 写 2,394 × 24 = 全天行写约 57,456 \(免费额度 57\.5%\)/);
  assert.doesNotMatch(t, /7,230 × 24/);
  // 对照两小时同在 12-27: 只写时刻
  assert.match(t, /每次调用的行写, 同一入口 01:00 对 00:00 UTC \(最近两个完整小时;/);
  // 对照两小时跨零点: 两边都带日期
  const cross = cfText({ prev: false, sql: { ...SQL, hours: hours.slice(0, 3) } });
  assert.match(cross, /每次调用的行写, 同一入口 12-26 23:00 对 12-26 22:00 UTC/);
  const cross2 = cfText({ prev: false, sql: { ...SQL, hours: [...hours.slice(0, 2), hour(at + 2 * H, 9_000, 50), hour(at + 3 * H, 10, 3)] } });
  assert.match(cross2, /每次调用的行写, 同一入口 12-27 00:00 对 12-26 23:00 UTC/);
  assert.match(cross2, /ws save 180 行写\/次 \(9,000 行写 \/ 50 次调用\), 12-26 23:00 144\.6 行写\/次 \(7,230 行写 \/ 50 次调用\), 多 24\.5%, 变差/);
  // 当天还没有完整小时 (最新一小时是 00:00): 不拿前一天的峰值推算全天
  const fresh = cfText({ prev: false, sql: { ...SQL, hours: hours.slice(0, 3) } });
  assert.match(fresh, /计量峰值小时: 12-27 UTC 还没有过完的整点, 不推算全天/);
  assert.doesNotMatch(fresh, /× 24 = 全天行写/);
});

test("perCall: 阈值与协议 quant.ts 同值", async () => {
  const { readFile } = await import("node:fs/promises");
  const q = await readFile(new URL("../../protocol/src/v1/quant.ts", import.meta.url), "utf8");
  assert.match(q, new RegExp(`QUANT_SAME_LOAD = ${QUANT_SAME_LOAD};`));
  assert.match(q, new RegExp(`QUANT_MIN_DEN = ${QUANT_MIN_DEN};`));
  assert.equal(perCall({ w: 40, n: 20 }, { w: 20, n: 20 }).cmp, "ok");
  assert.equal(perCall({ w: 40, n: 20 }, { w: 20, n: 26 }).cmp, "load");
  assert.equal(perCall({ w: 40, n: 19 }, { w: 20, n: 19 }).cmp, "sample");
  assert.equal(perCall({ w: 40, n: 0 }, { w: 20, n: 30 }).cmp, "one");
  assert.equal(perCall({ w: 40, n: 0 }, { w: 20, n: 0 }).cmp, "none");
});
