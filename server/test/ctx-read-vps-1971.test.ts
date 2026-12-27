import assert from "node:assert/strict";
import { test } from "node:test";
import type { Core } from "../src/core";
import type { VpsStoreReq, VpsStoreRes } from "../src/feed-store";
import { ReadLog } from "../src/ctx/read-log";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #1971: 跨群读记录存主人 VPS, Hub 库 ctx_read 不再每条写 3 行; VPS 不通照写库; 回合执行记录读到的同改前
function setup(up: { ok: boolean }) {
  const sql = memSql();
  const store = new CtxStore(sql);
  (store.vp as unknown as { can: () => boolean }).can = () => true;
  const kv = new Map<string, unknown>();
  let calls = 0;
  const call = async (req: VpsStoreReq): Promise<VpsStoreRes> => {
    calls++;
    if (!up.ok) throw new Error("VPS 不通");
    if (req.op === "get") return { records: req.keys.filter((k) => kv.has(k)).map((k) => ({ key: k, value: kv.get(k), rev: 1 })) } as VpsStoreRes;
    if (req.op === "put") for (const r of req.records) kv.set(r.key, JSON.parse(JSON.stringify(r.value)));
    return {};
  };
  const core = { ctx: { store } } as unknown as Core;
  const log = new ReadLog(() => core, call);
  const dbRows = () => sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM ctx_read").one().n;
  return { store, log, dbRows, calls: () => calls };
}

test("VPS 通: 记读不进库, 读出与改前同 (按时间, 范围)", async () => {
  const up = { ok: true };
  const { log, dbRows, calls } = setup(up);
  const t0 = Date.now() - 10_000;
  for (let i = 0; i < 5; i++) log.note("g1", "task", `r${i}`, "读消息", i === 3 ? "拦了" : "", t0 + i * 1000);
  log.note("g1", "other", "rX", "读消息", "", t0);
  await log.idle();
  assert.equal(dbRows(), 0, "Hub 库 ctx_read 0 行写");
  assert.ok(calls() <= 3, `一批存: get + put, 实际 ${calls()} 次`);
  const got = await log.reads("g1", "task", t0 + 1000, t0 + 3000);
  assert.deepEqual(got.map((r) => [r.room, r.denied]), [["r1", ""], ["r2", ""], ["r3", "拦了"]]);
  // 换实例 (缓存空) 照读
  assert.equal((await log.reads("g1", "other", 0, Date.now())).length, 1);
});

test("VPS 不通: 照改前写库, 读时库里的照给", async () => {
  const up = { ok: false };
  const { log, dbRows } = setup(up);
  const t0 = Date.now() - 5000;
  log.note("g1", "task", "r1", "读消息", "", t0);
  await log.idle();
  assert.equal(dbRows(), 1);
  log.note("g1", "task", "r2", "读消息", "", t0 + 1);
  assert.equal(dbRows(), 2, "刚存不进的一分钟内直接写库");
  up.ok = true;
  assert.deepEqual((await log.reads("g1", "task", 0, Date.now())).map((r) => r.room), ["r1", "r2"]);
});
