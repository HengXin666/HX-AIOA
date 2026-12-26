import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { OVERVIEW_SCAN } from "../src/constants";
import { CtxService } from "../src/ctx/service";
import { failRows, refusedOf } from "../src/ctx/dispatch-fail";
import { EventStore, type TailEdge, type TailSnap } from "../src/store";
import { OWNER_UID, chatCore } from "./chat-core";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1696 满载行读计量: 按线上 2026-12-26 07:00-10:00 UTC 的乘数 (人员池冷唤醒 32 次, 颁发人 72 条失败记录; ws overview 冷唤醒 2 次) 回放, 数 SELECT 返回的行;
// 改前改后都用这一份跑 (改前在 base 提交上跑同一文件), 打印 CF_LOAD_1696 一行 JSON
const FAIL_ROWS = 72;
const POOL_WAKES = 32;
const OVERVIEW_WAKES = 2;
const LIMIT = 0.2;
const G = "1001";
const KINDS = ["timeout", "no_quota"] as const;

function seedFails(sql: SqlStorage) {
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_fail (uid TEXT NOT NULL, gateway TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (uid, gateway, agent, kind)) WITHOUT ROWID");
  for (let i = 0; i < FAIL_ROWS; i++) {
    const kind = KINDS[i % 2]!;
    const agent = `a${Math.floor(i / 2)}`;
    sql.exec("INSERT INTO ctx_fail VALUES (?, 'gw', ?, ?, ?)", OWNER_UID, agent, kind, JSON.stringify({ gateway: "gw", agentId: agent, name: agent, kind, count: 1, at: 1_000 + i, said: "超时", room: G, seq: i + 1 }));
  }
}

// 一次冷唤醒 = 同一个库换一个新的存储包装 (按存储记的内存缓存随之清空), 看人员池: 标拒接 + 计数
function poolWake(t: ReturnType<typeof chatCore>) {
  const m = meteredSql(t.sql);
  Object.assign(t.core, { ctx: new CtxService(m.sql, null, () => t.core) });
  refusedOf(t.core, OWNER_UID);
  failRows(t.core, OWNER_UID);
  return m.rowsRead(/\bctx_fail/);
}

function fakeEdge(): TailEdge {
  let body: string | null = null;
  return { get: async () => (body ? (JSON.parse(body) as TailSnap) : null), put: async (s) => void (body = JSON.stringify(s)), drop: async () => void (body = null) };
}

const SRC = { id: "hark", name: "Hark", type: "agent" };
const msg = (i: number): Envelope => ({ id: `m${i}`, seq: 0, ts: 1_000 + i, kind: "event", channel: G, source: SRC, priority: "worth_reading", data: { title: `消息 ${i}`, severity: "info" } }) as Envelope;
const card = (turn: number, state: string): Envelope => ({ id: `card${turn}`, seq: 0, ts: 9_000 + turn, kind: "event", channel: G, source: SRC, dedupeKey: `turn${turn}`, priority: "happening", data: { title: "回合", severity: "info", card: { state, ...(state === "going" ? {} : { parts: [{ text: "好了" }] }) } } }) as Envelope;

function evRows(sql: SqlStorage) {
  const exec = sql.exec.bind(sql);
  let rows = 0;
  sql.exec = ((q: string, ...b: unknown[]) => {
    const r = exec(q, ...b);
    if (/^\s*select\b/i.test(q) && /\bFROM ev\b/.test(q)) rows += r.toArray().length;
    return r;
  }) as typeof sql.exec;
  return { take: () => ((r) => ((rows = 0), r))(rows) };
}

// 热实例: 总览一次, 来几条消息, 云 Agent 一个回合 (开张卡只留内存, 中间又来消息, 落定); 然后休眠, 下一次冷唤醒看总览
async function overviewCycles(): Promise<{ reads: number[]; same: boolean }> {
  const sql = memSql();
  const edge = fakeEdge();
  const boot = new EventStore(sql, (fn) => fn(), edge);
  let n = 0;
  for (; n < 1_200; n++) boot.put(msg(n));
  await boot.latest(OVERVIEW_SCAN);
  await boot.edgeIdle();
  const m = evRows(sql);
  const reads: number[] = [];
  let hot = boot;
  for (let w = 0; w < OVERVIEW_WAKES; w++) {
    hot.pendOpen(card(w, "going"));
    for (let k = 0; k < 5; k++) hot.put(msg(n++));
    hot.settleInPlace(card(w, "done"));
    await hot.edgeIdle();
    m.take();
    const cold = new EventStore(sql, (fn) => fn(), edge);
    await cold.latest(OVERVIEW_SCAN);
    reads.push(m.take());
    hot = cold;
  }
  const truth = new EventStore(sql, (fn) => fn(), null).recent(OVERVIEW_SCAN).map((e) => [e.id, e.seq]);
  const same = JSON.stringify((await hot.latest(OVERVIEW_SCAN)).map((e) => [e.id, e.seq])) === JSON.stringify(truth);
  return { reads, same };
}

test("满载计量 (#1696): 人员池 ctx_fail 与 ws overview 冷唤醒行读都压到原来两成以内", async () => {
  const t = chatCore();
  seedFails(t.sql);
  const deploy = poolWake(t);
  const pool = Array.from({ length: POOL_WAKES }, () => poolWake(t));
  const poolRows = pool.reduce((a, b) => a + b, 0);
  const poolBase = POOL_WAKES * FAIL_ROWS;

  const ov = await overviewCycles();
  const ovRows = ov.reads.reduce((a, b) => a + b, 0);
  const ovBase = OVERVIEW_WAKES * OVERVIEW_SCAN;

  console.log(`CF_LOAD_1696 ${JSON.stringify({ pool: { wakes: POOL_WAKES, rows: poolRows, legacy: poolBase, firstWakeAfterDeploy: deploy }, overview: { wakes: OVERVIEW_WAKES, rows: ovRows, perWake: ov.reads, legacy: ovBase } })}`);
  assert.ok(ov.same, "冷唤醒接上的总览尾巴与整段读一致");
  assert.ok(poolRows <= poolBase * LIMIT, `人员池 ctx_fail ${poolRows} 行, 改前口径 ${poolBase}`);
  assert.ok(ovRows <= ovBase * LIMIT, `ws overview ${ovRows} 行, 改前口径 ${ovBase}`);
});
