import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore, type Bridge } from "../src/ctx/store";
import type { VpsStoreReq } from "../src/feed-store";
import { memSql } from "./sql";

// #1869: 桥接回合落定 (replied) 与出错 (failed 带原因) 也记叠层 + VPS, 不写 ctx_bridge; 叠层里出错的回合重开也在叠层;
// 已不在的令牌的转发行不在每天的清理里一次删光, 记待删单, 每半小时删一份
const NOW = 1_800_000_000_000;
const MIN = 60_000;
const ROW: Bridge = { gid: "g", seq: 1, room: "r", gateway: "gw", mid: "m1", state: "forwarded", reason: "", at: NOW, done: 0 };

function logged() {
  const raw = memSql();
  raw.exec("CREATE TABLE ev (seq INTEGER PRIMARY KEY, ts INTEGER)"); // 叠层读近一段开着的按 ev 找起点
  const log: string[] = [];
  const sql = { exec: (q: string, ...b: unknown[]) => (/ctx_bridge/.test(q) && !/^\s*(select|with|create|alter|drop)/i.test(q) && log.push(q), raw.exec(q, ...b)) } as unknown as SqlStorage;
  return { raw, sql, log };
}

// 上线前吊销的一次性整表清理 (#1043) 当作跑过
const skipOrphans = (raw: SqlStorage) => raw.exec("INSERT INTO ctx_mark (k, v) VALUES ('orphans-1043', '1')");

// 假的 VPS pstore: down 时抛
function vps() {
  const recs = new Map<string, unknown>();
  const st = { down: false, recs };
  const call = async (req: VpsStoreReq) => {
    if (st.down) throw new Error("down");
    if (req.op === "put") for (const r of req.records) recs.set(r.key, structuredClone(r.value));
    if (req.op === "delete") recs.delete(req.seg);
    return {};
  };
  return { st, call };
}

async function armed() {
  const { raw, sql, log } = logged();
  const s = new CtxStore(sql);
  const v = vps();
  s.bridge(ROW); // 库里已有的行 (叠层接上之前写的)
  await s.vp.sync(v.call, (c) => s.wroteRows(c));
  s.openTurns();
  log.length = 0;
  return { raw, s, v, log };
}

test("出错落定记叠层带原因, 不写 ctx_bridge; 读出的行与改前一致", async () => {
  const { s, v, log } = await armed();
  s.bridgeDone(s.bridgeByMid("gw", "m1")!, "failed", "超时没等到回调", NOW + MIN);
  await s.vp.sync(v.call, (c) => s.wroteRows(c));
  assert.deepEqual(log, []);
  const b = s.bridgeByMid("gw", "m1")!;
  assert.equal(b.state, "failed");
  assert.equal(b.reason, "超时没等到回调");
  assert.equal(b.done, NOW + MIN);
  assert.equal(s.bridgeOf("g", 1)?.reason, "超时没等到回调", "按主键读也叠上原因");
  assert.equal(s.openTurns().length, 0);
  assert.equal(v.st.recs.size, 1, "存进 VPS 一条");
});

test("落定 replied 记叠层, 不写库", async () => {
  const { s, log } = await armed();
  s.bridgeDone(s.bridgeByMid("gw", "m1")!, "replied", "", NOW + MIN);
  assert.deepEqual(log, []);
  assert.equal(s.bridgeByMid("gw", "m1")?.state, "replied");
});

test("叠层里出错的回合重开: 回到等回调, 原因清空, 截止从 now 算, 不写库; 再落定成盯梢仍在叠层", async () => {
  const { raw, s, log } = await armed();
  s.bridgeDone(s.bridgeByMid("gw", "m1")!, "failed", "x", NOW + MIN);
  s.bridgeAlive(s.bridgeByMid("gw", "m1")!, NOW + 2 * MIN);
  let b = s.bridgeByMid("gw", "m1")!;
  assert.deepEqual([b.state, b.reason, b.done], ["forwarded", "", NOW + 2 * MIN]);
  assert.equal(s.openTurns().length, 1);
  s.bridgeAlive(b, NOW + 3 * MIN);
  assert.equal(s.bridgeByMid("gw", "m1")!.done, NOW + 3 * MIN, "重开后再说还在跑, 截止接着往后");
  s.bridgeDone(s.bridgeByMid("gw", "m1")!, "watching", "", NOW + 4 * MIN);
  b = s.bridgeByMid("gw", "m1")!;
  assert.equal(b.state, "watching");
  // 改前那条按状态的 UPDATE 照跑 (库里别的行), 叠层里的行不在它的范围里, 一行没写
  assert.ok(log.every((q) => /^UPDATE ctx_bridge SET state = 'forwarded'/.test(q)), log.join("\n"));
  assert.equal(raw.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = 'g' AND seq = 1").one().state, "forwarded");
  assert.equal(raw.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = 'g' AND seq = 1").one().done, 0);
});

test("VPS 存不进: 当场照改前写库, 原因一起写进去", async () => {
  const { raw, s, v, log } = await armed();
  v.st.down = true;
  s.bridgeDone(s.bridgeByMid("gw", "m1")!, "failed", "回复出错", NOW + MIN);
  await s.vp.sync(v.call, (c) => s.wroteRows(c));
  assert.equal(log.length, 1);
  const r = raw.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = 'g' AND seq = 1").one();
  assert.deepEqual([r.state, r.reason, r.done], ["failed", "回复出错", NOW + MIN]);
});

test("没接 VPS (叠层不可用) 照改前一条 UPDATE", () => {
  const { sql, log } = logged();
  const s = new CtxStore(sql);
  s.bridge(ROW);
  log.length = 0;
  s.bridgeDone(s.bridgeByMid("gw", "m1")!, "failed", "x", NOW + MIN);
  assert.equal(log.length, 1);
  assert.equal(s.bridgeByMid("gw", "m1")?.reason, "x");
});


// 登记行 (#1869): 派活判坑位后占坑 (claim) 再记 mid, 原来插入 3 行 + 回填 mid 约 2.2 行; 叠层可用时整行只在内存 + VPS, 叠层不可用时拿到 mid 一次插入
async function fresh() {
  const { raw, sql, log } = logged();
  const s = new CtxStore(sql);
  const v = vps();
  await s.vp.sync(v.call, (c) => s.wroteRows(c));
  s.openTurns();
  return { raw, sql, s, v, log };
}
const N1: Bridge = { ...ROW, mid: "" };

test("登记行: 占坑与记 mid 不写 ctx_bridge, 存进 VPS 一条; 各处读都看得到, 同库里那一行", async () => {
  const { raw, s, v, log } = await fresh();
  s.bridge(N1, true);
  assert.equal(s.openTurns().length, 1, "占坑立刻占着坑位");
  assert.equal(s.bridgeOf("g", 1)?.mid, "");
  s.bridge({ ...N1, mid: "m1" });
  await s.vp.sync(v.call, (c) => s.wroteRows(c), NOW, (b) => s.landRow(b));
  assert.deepEqual(log, []);
  assert.equal(raw.exec<{ n: number }>("SELECT count(*) AS n FROM ctx_bridge").one().n, 0);
  assert.equal([...v.st.recs.keys()].length, 1);
  assert.equal(s.bridgeByMid("gw", "m1")?.seq, 1);
  assert.equal(s.bridgeAt("r", 1)?.mid, "m1");
  assert.equal(s.bridgesAt("r", 1).length, 1);
  assert.equal(s.bridgesOn("gw", NOW - MIN, 10)[0]?.mid, "m1");
  assert.equal(s.bridgeBefore("g", "r", 2)?.seq, 1);
  assert.equal(s.bridgeLatestMany(["g"]).get("g")?.seq, 1);
  assert.deepEqual(s.busyRooms("g", NOW + MIN), ["r"]);
  // 回调落定成盯梢, 再停: 一直不写库
  s.bridgeDone(s.bridgeByMid("gw", "m1")!, "watching", "", NOW + MIN);
  s.bridgeEnd(s.bridgeByMid("gw", "m1")!, NOW + 2 * MIN);
  assert.equal(s.bridgeByMid("gw", "m1")?.state, "replied");
  assert.equal(s.bridgeOf("g", 1)?.state, "replied");
  assert.deepEqual(log, []);
});

test("登记行: 换实例从 VPS 拉回, 读到的同改前", async () => {
  const { sql, s, v } = await fresh();
  s.bridge(N1, true);
  s.bridge({ ...N1, mid: "m1" });
  s.bridgeDone(s.bridgeByMid("gw", "m1")!, "failed", "回复出错", NOW + MIN);
  await s.vp.sync(v.call, (c) => s.wroteRows(c));
  const s2 = new CtxStore(sql);
  const list = async (req: VpsStoreReq) => (req.op === "list" ? { records: [...v.st.recs].map(([key, value], i) => ({ key, value, rev: i + 1 })), more: false } : v.call(req));
  assert.ok(await s2.vp.load(list));
  s2.memReset();
  const b = s2.bridgeByMid("gw", "m1")!;
  assert.deepEqual([b.state, b.reason, b.done, b.mid], ["failed", "回复出错", NOW + MIN, "m1"]);
  assert.equal(s2.bridgeOf("g", 1)?.state, "failed");
});

test("登记行: VPS 存不进时整行进库 (一次 upsert), 叠层回合照改前 UPDATE", async () => {
  const { raw, s, v, log } = await fresh();
  s.bridge(N1, true);
  s.bridge({ ...N1, mid: "m1" });
  s.bridgeDone(s.bridgeByMid("gw", "m1")!, "failed", "x", NOW + MIN);
  v.st.down = true;
  await s.vp.sync(v.call, (c) => s.wroteRows(c), NOW, (b) => s.landRow(b));
  const r = raw.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = 'g' AND seq = 1").one();
  assert.deepEqual([r.mid, r.state, r.reason], ["m1", "failed", "x"]);
  assert.equal(log.filter((q) => /^INSERT/.test(q)).length, 1);
  assert.equal(s.bridgeByMid("gw", "m1")?.state, "failed");
});

test("没接 VPS: 占坑只在内存, 拿到 mid 一次插入 (不再插入后回填 mid)", () => {
  const { raw, sql, log } = logged();
  const s = new CtxStore(sql);
  s.openTurns();
  s.bridge(N1, true);
  assert.deepEqual(log, []);
  assert.deepEqual(s.busyRooms("g", NOW + MIN), ["r"]);
  s.bridge({ ...N1, mid: "m1" });
  assert.equal(log.length, 1);
  assert.match(log[0]!, /^INSERT INTO ctx_bridge/);
  assert.equal(raw.exec<Bridge>("SELECT * FROM ctx_bridge").one().mid, "m1");
  assert.equal(s.bridgeByMid("gw", "m1")?.seq, 1);
});

test("没接 VPS: 别的回合按状态落定前, 只在内存的占坑先进库, 同改前一起命中", () => {
  const { raw, sql } = logged();
  const s = new CtxStore(sql);
  s.bridge({ ...ROW, seq: 2, at: NOW + 1000 });
  s.bridge({ ...N1, seq: 1 }, true);
  s.bridgeDone(s.bridgeByMid("gw", "m1")!, "failed", "x", NOW + MIN);
  const rows = raw.exec<Bridge>("SELECT seq, state FROM ctx_bridge ORDER BY seq").toArray();
  assert.deepEqual(rows.map((r) => [r.seq, r.state]), [[1, "failed"], [2, "failed"]]);
});
