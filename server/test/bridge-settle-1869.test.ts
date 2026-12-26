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
  const log: string[] = [];
  const sql = { exec: (q: string, ...b: unknown[]) => (/ctx_bridge/.test(q) && !/^\s*(select|with)/i.test(q) && log.push(q), raw.exec(q, ...b)) } as unknown as SqlStorage;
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
  await s.vp.sync(v.call, (c) => s.wroteRows(c));
  s.bridge(ROW);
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

