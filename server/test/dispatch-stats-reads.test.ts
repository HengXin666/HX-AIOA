import assert from "node:assert/strict";
import { test } from "node:test";
import { DISPATCH_STATS_WINDOW_MS, dispatchStatsCount, type DispatchStatsRow, type RoomDispatchStats } from "@hx-aioa/protocol";
import type { Principal } from "../src/core";
import { CtxService } from "../src/ctx/service";
import { DISPATCH_STATS_ROUTES } from "../src/ctx/dispatch-stats";
import { BASE, chatCore } from "./chat-core";
import { memSql } from "./sql";

// 调度统计读行 (#2065): 原来每读一次就整窗读近 3 天落定的转发行 (线上约 1,190 行/次);
// 改后读内存里那份 (CtxStore.settledLong / openTurns, 同回执观测与派活没接成), 同一实例第二次起不读 ctx_bridge, 结果与改前 SQL 路径逐条相同
const DAY = 86_400_000;
const MIN = 60_000;
const [G1, G2] = ["g1", "g2"];
const OPEN = new Set(["forwarded", "watching", "queued"]);
// 改前那条 SQL, 只在这里当对拍的参照
const OLD_SQL = `SELECT room, gid, seq, state, at, done, reason FROM ctx_bridge INDEXED BY ctx_bridge_settled WHERE state IN ('replied', 'failed') AND done > ? AND at > ?
  UNION ALL SELECT room, gid, seq, state, at, done, reason FROM ctx_bridge INDEXED BY ctx_bridge_gopen WHERE state IN ('forwarded', 'watching', 'queued')`;

function counting(sql: SqlStorage) {
  const n = { bridge: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    if (/^\s*(SELECT|WITH)\b/i.test(q) && /\bFROM ctx_bridge\b/i.test(q)) n.bridge += exec(q, ...b).toArray().length;
    return exec(q, ...b);
  }) as SqlStorage["exec"];
  return n;
}

function setup() {
  const base = memSql();
  const n = counting(base);
  const t = chatCore([], base);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: () => [] } });
  t.chats.replaceChat({ channel: G1, title: "产研群", updated: 1 });
  t.chats.replaceChat({ channel: G2, title: "后端群", updated: 1 });
  let seq = 0;
  const put = (room: string, gid: string, state: "forwarded" | "watching" | "replied" | "failed" | "queued", at: number, done = 0, reason = "") => ctx.store.bridge({ gid, seq: ++seq, room, gateway: "gw", mid: `m${seq}`, state, reason, at, done });
  return { t, ctx, put, n };
}

async function get(core: unknown): Promise<RoomDispatchStats> {
  const r = DISPATCH_STATS_ROUTES[0]!;
  const who: Partial<Principal> = { owner: true };
  const res = await r.handler({ core, who, req: new Request(`${BASE}${r.path}`), url: new URL(`${BASE}${r.path}`), params: [] } as never);
  return JSON.parse(await res.text()) as RoomDispatchStats;
}

function seed(put: ReturnType<typeof setup>["put"]) {
  const now = Date.now();
  put(G1, "a", "replied", now - 2 * DAY, now - 2 * DAY + MIN);
  put(G1, "a", "replied", now - DAY, now - DAY + MIN);
  put(G1, "b", "failed", now - 3 * MIN, now - 2 * MIN, "timeout");
  put(G1, "b", "forwarded", now - 40 * MIN, 0);
  put(G1, "c", "watching", now - 5 * MIN, now - MIN);
  put(G1, "d", "queued", now - MIN, 0);
  put(G1, "a", "replied", now - 4 * DAY, now - 4 * DAY + MIN); // 窗口外
  put(G1, "e", "replied", now - 4 * DAY, now - MIN); // 窗口前派出, 窗口里落定: 不算
  put(G2, "e", "replied", now - 10 * MIN, now - 5 * MIN);
}

// 改前的读法: SQL 加库里没有的登记行, 叠上叠层再按窗口筛
function oldRows(s: ReturnType<typeof setup>, since: number): DispatchStatsRow[] {
  const vp = s.ctx.store.vp;
  return [...s.t.sql.exec<DispatchStatsRow>(OLD_SQL, since, since).toArray(), ...vp.freshBase().filter((r) => OPEN.has(r.state) || (r.done > since && r.at > since))]
    .map((r) => vp.over(r as never) as DispatchStatsRow)
    .filter((r) => OPEN.has(r.state) || (r.done > since && r.at > since));
}

test("调度统计 (#2065): 结果与改前 SQL 路径逐条相同, 同一实例第二次起不读 ctx_bridge; 新落定的照算", async () => {
  const s = setup();
  seed(s.put);
  const now = Date.now();
  const since = now - DISPATCH_STATS_WINDOW_MS;
  const want = [...dispatchStatsCount(oldRows(s, since), since, now)].map(([room, c]) => ({ room, ...c }));

  s.n.bridge = 0;
  const first = await get(s.t.core);
  const cold = s.n.bridge;
  s.n.bridge = 0;
  const again = await get(s.t.core);
  const warm = s.n.bridge;
  console.log(`调度统计读 ctx_bridge: 头一次 ${cold} 行, 第二次 ${warm} 行`);

  const pick = (r: RoomDispatchStats) => r.rooms.map(({ name: _n, ...c }) => c).sort((a, b) => a.room.localeCompare(b.room));
  assert.deepEqual(pick(first), want.sort((a, b) => a.room.localeCompare(b.room)), "与改前逐条相同");
  assert.deepEqual(pick(again), pick(first));
  assert.equal(warm, 0, "第二次不读 ctx_bridge");

  // 新落定一行: 跟着写入进内存, 不读库也算进去
  s.put(G2, "f", "replied", now - 2 * MIN, now - MIN);
  s.n.bridge = 0;
  const third = await get(s.t.core);
  assert.equal(s.n.bridge, 0, "新落定的不回库里读");
  assert.equal(third.rooms.find((r) => r.room === G2)!.sent, first.rooms.find((r) => r.room === G2)!.sent + 1);
});

test("调度统计 (#2065): 换实例 (内存清空) 头一次读一遍, 结果不变", async () => {
  const s = setup();
  seed(s.put);
  const first = await get(s.t.core);
  const ctx2 = new CtxService(s.t.sql, null, () => s.t.core);
  Object.assign(s.t.core, { ctx: ctx2 });
  s.n.bridge = 0;
  const cold = await get(s.t.core);
  assert.ok(s.n.bridge > 0, "换实例头一次读库");
  assert.deepEqual(cold.rooms, first.rooms);
});
