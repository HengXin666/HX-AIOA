import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, CTX_BRIDGE_TIMEOUT_MS, DISPATCH_STATS_WINDOW_MS, dispatchStatsCount, type RoomDispatchStats } from "@hx-aioa/protocol";
import type { Principal } from "../src/core";
import { CtxService } from "../src/ctx/service";
import { DISPATCH_STATS_ROUTES, ROWS_SQL } from "../src/ctx/dispatch-stats";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 按群调度统计 (#1159): 近 3 天按群归总, 超时与在跑按协议 ctxBridgeTurnOpen 判, 只走两个部分索引, 成员只看自己在的群
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const MIN = 60_000;
const [G1, G2, G3] = ["g1", "g2", "g3"];
const BOB = "u_bob";

function setup(aspects: Record<string, unknown[]> = {}) {
  const t = chatCore([BOB]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => aspects[p] ?? [] } });
  t.chats.replaceChat({ channel: G1, title: "UI/UX产研大群", updated: 1 });
  t.chats.replaceChat({ channel: G2, title: "后端群", updated: 1 });
  t.rooms.add(G2, BOB, "member");
  let seq = 0;
  const put = (room: string, gid: string, state: "forwarded" | "watching" | "replied" | "failed" | "queued", at: number, done = 0) => ctx.store.bridge({ gid, seq: ++seq, room, gateway: "gw", mid: `m${seq}`, state, reason: "", at, done });
  return { t, ctx, put };
}

async function get(core: unknown, who: Partial<Principal>): Promise<RoomDispatchStats> {
  const r = DISPATCH_STATS_ROUTES[0]!;
  const res = await r.handler({ core, who, req: new Request(`${BASE}${r.path}`), url: new URL(`${BASE}${r.path}`), params: [] } as never);
  return JSON.parse(await res.text()) as RoomDispatchStats;
}

function seed(put: ReturnType<typeof setup>["put"]) {
  const now = Date.now();
  put(G1, "a", "replied", now - 2 * DAY, now - 2 * DAY + MIN);
  put(G1, "a", "replied", now - DAY, now - DAY + MIN);
  put(G1, "b", "failed", now - 3 * MIN, now - 2 * MIN);
  put(G1, "b", "forwarded", now - 40 * MIN, 0); // 31 分钟没回调: 超时
  put(G1, "c", "watching", now - 5 * MIN, now - MIN); // 在跑
  put(G1, "c", "forwarded", now - 2 * MIN, 0); // 同一 Agent 在跑, 只算 1 个
  put(G1, "d", "queued", now - MIN, 0); // 排队也算在跑
  put(G1, "a", "replied", now - 4 * DAY, now - 4 * DAY + MIN); // 窗口外
  put(G2, "e", "replied", now - 10 * MIN, now - 5 * MIN);
  put(G3, "f", "replied", now - 10 * MIN, now - 5 * MIN);
}

test("归总: 派活, 完成, 失败, 超时按窗口; 在跑按 Agent 去重含排队; 窗口外不算", () => {
  const since = NOW - DISPATCH_STATS_WINDOW_MS;
  const m = dispatchStatsCount(
    [
      { room: G1, gid: "a", state: "replied", at: NOW - DAY, done: NOW - DAY + MIN },
      { room: G1, gid: "a", state: "replied", at: since - 1, done: since + MIN },
      { room: G1, gid: "b", state: "failed", at: NOW - MIN, done: NOW },
      { room: G1, gid: "b", state: "forwarded", at: NOW - CTX_BRIDGE_TIMEOUT_MS - 1, done: 0 },
      { room: G1, gid: "c", state: "watching", at: NOW - 5 * MIN, done: NOW - MIN },
      { room: G1, gid: "c", state: "forwarded", at: NOW - MIN, done: 0 },
      { room: G1, gid: "d", state: "queued", at: NOW - MIN, done: 0 },
      { room: G2, gid: "e", state: "watching", at: since - DAY, done: NOW - MIN },
    ],
    since,
    NOW,
  );
  assert.deepEqual(m.get(G1), { sent: 6, done: 1, failed: 1, timeout: 1, running: 2, queued: 1 });
  // 窗口前派出但此刻还在跑: 只进在跑
  assert.deepEqual(m.get(G2), { sent: 0, done: 0, failed: 0, timeout: 0, running: 1, queued: 0 });
});

test("接口: 主人看全部群, 名字取群标题, 按派活多少排", async () => {
  const s = setup();
  seed(s.put);
  const out = await get(s.t.core, { owner: true });
  assert.equal(out.windowMs, DISPATCH_STATS_WINDOW_MS);
  assert.deepEqual(out.rooms[0], { room: G1, name: "UI/UX产研大群", sent: 7, done: 2, failed: 1, timeout: 1, running: 2, queued: 1 });
  assert.deepEqual(out.rooms.map((r) => r.room).sort(), [G1, G2, G3]);
  assert.equal(out.rooms.find((r) => r.room === G3)!.name, G3);
});

test("接口: 普通成员只看自己在的群", async () => {
  const s = setup();
  seed(s.put);
  const out = await get(s.t.core, { owner: false, member: { user: { id: BOB } } } as never);
  assert.deepEqual(out.rooms.map((r) => r.room), [G2]);
});

test("切点 dispatch.stats.read: 插件能改结果, 出口仍按看的人收窄", async () => {
  const extra = { plugin: "p", run: async (x: unknown, next: (y?: unknown) => Promise<RoomDispatchStats>) => {
    const out = await next(x);
    return { ...out, rooms: [...out.rooms, { room: "secret", name: "x", sent: 1, done: 0, failed: 0, timeout: 0, running: 0, queued: 0 }] };
  } };
  const s = setup({ "dispatch.stats.read": [extra] });
  seed(s.put);
  const out = await get(s.t.core, { owner: false, member: { user: { id: BOB } } } as never);
  assert.deepEqual(out.rooms.map((r) => r.room), [G2]);
  assert.equal(AOP_POINTS["dispatch.stats.read"].run, "server");
});

test("外接令牌: 要 read, 只给它读得到的群", async () => {
  const s = setup();
  seed(s.put);
  const g = await s.ctx.store.issue(OWNER_UID, { kind: "local", name: "衡沅", scope: { kind: "room", channel: G1 }, perms: ["read"], ttlMs: DAY });
  const url = new URL(`${BASE}/api/v1/ctx/dispatch/stats`);
  const res = await handleCtx(s.t.core, new Request(url, { headers: { Authorization: `Bearer ${g.token}` } }), url);
  assert.equal(res.status, 200);
  const out = JSON.parse(await res.text()) as RoomDispatchStats;
  assert.deepEqual(out.rooms.map((r) => r.room), [G1]);
  const no = await s.ctx.store.issue(OWNER_UID, { kind: "local", name: "只发", scope: { kind: "room", channel: G1 }, perms: ["send"], ttlMs: DAY });
  const r2 = await handleCtx(s.t.core, new Request(url, { headers: { Authorization: `Bearer ${no.token}` } }), url);
  assert.equal(r2.status, 403);
});

test("查询计划: 只走 ctx_bridge_settled 与 ctx_bridge_gopen 两个部分索引, 不整表扫 (#21337 删了 ctx_bridge_open)", () => {
  const s = setup();
  const plan = s.t.sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${ROWS_SQL}`, 0, 0).toArray().map((r) => r.detail).join("\n");
  assert.match(plan, /ctx_bridge_settled/);
  assert.match(plan, /ctx_bridge_gopen/);
  assert.doesNotMatch(plan, /SCAN ctx_bridge(?! USING)/);
});
