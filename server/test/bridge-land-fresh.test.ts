import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore, type Bridge } from "../src/ctx/store";
import type { VpsStoreReq } from "../src/feed-store";
import { memSql } from "./sql";

// #2250: 登记行进库前先比库里那行; VPS 掉线时删不掉的旧登记行换实例后被拉回, 再存不进时不再整行 upsert 重写
const NOW = 1_800_000_000_000;
const MIN = 60_000;
const ROW: Bridge = { gid: "g", seq: 1, room: "r", gateway: "gw", mid: "m1", state: "forwarded", reason: "", at: NOW, done: 0 };

function logged(raw = memSql()) {
  const log: string[] = [];
  const sql = { exec: (q: string, ...b: unknown[]) => (/ctx_bridge/.test(q) && !/^\s*(select|with|create|alter|drop)/i.test(q) && log.push(q), raw.exec(q, ...b)) } as unknown as SqlStorage;
  return { raw, sql, log };
}

function vps() {
  const recs = new Map<string, unknown>();
  const st = { down: false, noDelete: false, recs };
  const call = async (req: VpsStoreReq) => {
    if (req.op === "list") return { records: [...recs].map(([key, value], i) => ({ key, value, rev: i + 1 })), more: false };
    if (st.down || (st.noDelete && req.op === "delete")) throw new Error("down");
    if (req.op === "put") for (const r of req.records) recs.set(r.key, structuredClone(r.value));
    if (req.op === "delete") recs.delete(req.seg);
    return {};
  };
  return { st, call };
}

async function store(raw?: SqlStorage) {
  const l = logged(raw);
  l.raw.exec("CREATE TABLE IF NOT EXISTS ev (seq INTEGER PRIMARY KEY, ts INTEGER)");
  return { ...l, s: new CtxStore(l.sql) };
}

const sync = (s: CtxStore, call: (r: VpsStoreReq) => Promise<unknown>) => s.vp.sync(call as never, (c) => s.wroteRows(c), NOW, (b) => s.landRow(b));
const bridgeRows = (raw: SqlStorage) => raw.exec<Bridge>("SELECT * FROM ctx_bridge ORDER BY seq").toArray();

test("拉回的旧登记行库里已一样: 再存不进时不写, 只插入新的一行", async () => {
  const v = vps();
  const a = await store();
  await sync(a.s, v.call);
  a.s.bridge({ ...ROW, mid: "" }, true);
  a.s.bridge(ROW);
  await sync(a.s, v.call);
  // 第一次掉线: 登记行进库一次 INSERT, VPS 上那条删不掉
  v.st.down = true;
  a.s.bridge({ ...ROW, seq: 2, mid: "" }, true);
  a.s.bridge({ ...ROW, seq: 2, mid: "m2" });
  await sync(a.s, v.call);
  assert.equal(a.log.filter((q) => /^INSERT INTO ctx_bridge/.test(q)).length, 2);
  const before = bridgeRows(a.raw);
  // 换实例: 从 VPS 拉回, seq 1 又成登记行; 再来一行新的, 这时 VPS 又存不进
  v.st.down = false;
  const b = await store(a.raw);
  assert.ok(await b.s.vp.load(v.call as never));
  b.s.memReset();
  assert.equal(b.s.vp.freshOf("g", 1)?.mid, "m1", "旧登记行被拉回");
  v.st.down = true;
  b.s.bridge({ ...ROW, seq: 3, mid: "", at: NOW + MIN }, true);
  b.s.bridge({ ...ROW, seq: 3, mid: "m3", at: NOW + MIN });
  b.log.length = 0;
  await sync(b.s, v.call);
  assert.deepEqual(b.log.map((q) => q.slice(0, 23)), ["INSERT INTO ctx_bridge "], b.log.join("\n"));
  const after = bridgeRows(b.raw);
  assert.deepEqual(after.slice(0, 2), before, "库里旧行不动");
  assert.deepEqual(after.map((r) => [r.seq, r.mid]), [[1, "m1"], [2, "m2"], [3, "m3"]]);
  assert.equal(b.s.bridgeByMid("gw", "m1")?.seq, 1, "读出的行同改前");
});

test("拉回的旧登记行在叠层里改过: 进库只写变了的列", async () => {
  const v = vps();
  const a = await store();
  await sync(a.s, v.call);
  a.s.bridge({ ...ROW, mid: "" }, true);
  a.s.bridge(ROW);
  await sync(a.s, v.call);
  v.st.noDelete = true;
  a.s.bridge({ ...ROW, seq: 2 }); // 触发一次存 VPS
  v.st.down = true;
  await sync(a.s, v.call);
  v.st.down = false;
  v.st.noDelete = false;
  const b = await store(a.raw);
  assert.ok(await b.s.vp.load(v.call as never));
  b.s.memReset();
  b.log.length = 0;
  v.st.down = true;
  b.s.bridgeDone(b.s.bridgeByMid("gw", "m1")!, "failed", "回复出错", NOW + MIN);
  await sync(b.s, v.call);
  assert.ok(b.log.every((q) => !/^INSERT INTO ctx_bridge/.test(q)), b.log.join("\n"));
  const r = b.raw.exec<Bridge>("SELECT * FROM ctx_bridge WHERE gid = 'g' AND seq = 1").one();
  assert.deepEqual([r.state, r.reason, r.done], ["failed", "回复出错", NOW + MIN]);
});
