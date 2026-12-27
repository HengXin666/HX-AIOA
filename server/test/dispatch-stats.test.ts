import assert from "node:assert/strict";
import { after, test } from "node:test";
import { AOP_POINTS, BRIDGE_REASON, CTX_BRIDGE_TIMEOUT_MS, DISPATCH_STATS_WINDOW_MS, QUANT_NO_BASE, dispatchStatsCount, emptyFailCounts, type RoomDispatchStats } from "@hx-aioa/protocol";
import type { Principal } from "../src/core";
import { CtxService } from "../src/ctx/service";
import { DAY_SQL, DISPATCH_STATS_ROUTES } from "../src/ctx/dispatch-stats";
import { handleCtx } from "../src/ctx/route";
import { failWindow } from "../src/ctx/dispatch-fail";
import { grantOwnerOf } from "../src/ctx/store-gone";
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
  const put = (room: string, gid: string, state: "forwarded" | "watching" | "replied" | "failed" | "queued", at: number, done = 0, reason = "") => ctx.store.bridge({ gid, seq: ++seq, room, gateway: "gw", mid: `m${seq}`, state, reason, at, done });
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
  const kinds = { ...emptyFailCounts(), timeout: 1 };
  assert.deepEqual(m.get(G1), { sent: 6, done: 1, failed: 1, timeout: 1, running: 2, queued: 1, kinds });
  // 窗口前派出但此刻还在跑: 只进在跑
  assert.deepEqual(m.get(G2), { sent: 0, done: 0, failed: 0, timeout: 0, running: 1, queued: 0, kinds: emptyFailCounts() });
});

test("接口: 主人看全部群, 名字取群标题, 按派活多少排", async () => {
  const s = setup();
  seed(s.put);
  const out = await get(s.t.core, { owner: true });
  assert.equal(out.windowMs, DISPATCH_STATS_WINDOW_MS);
  assert.deepEqual(out.rooms[0], { room: G1, name: "UI/UX产研大群", sent: 7, done: 2, failed: 1, timeout: 1, running: 2, queued: 1, kinds: { ...emptyFailCounts(), timeout: 1 } });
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

test("查询计划: 每日汇总只走 ctx_bridge_settled 与 ctx_bridge_gopen 两个部分索引, 不整表扫 (#21337 删了 ctx_bridge_open)", () => {
  const s = setup();
  const plan = s.t.sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${DAY_SQL}`, 0, 0, 0, 0, 0).toArray().map((r) => r.detail).join("\n");
  assert.match(plan, /ctx_bridge_settled/);
  assert.match(plan, /ctx_bridge_gopen/);
  assert.doesNotMatch(plan, /SCAN ctx_bridge(?! USING)/);
});

test("口径 (#1736): 落定原因是超时的算超时不算失败, 拒接与没额度进四类, 与派活没接成同一分类", () => {
  const since = NOW - DISPATCH_STATS_WINDOW_MS;
  const m = dispatchStatsCount(
    [
      { room: G1, gid: "a", state: "failed", at: NOW - DAY, done: NOW - DAY + MIN, reason: BRIDGE_REASON.stalled },
      { room: G1, gid: "b", state: "failed", at: NOW - DAY, done: NOW - DAY + MIN, reason: '它回复拒绝接活 ("不接"), 接入方式不对, 请接入它的人检查后再用' },
      { room: G1, gid: "c", state: "failed", at: NOW - DAY, done: NOW - DAY + MIN, reason: "上游 402 额度用完" },
      { room: G1, gid: "d", state: "failed", at: NOW - DAY, done: NOW - DAY + MIN, reason: "网络断了" },
    ],
    since,
    NOW,
  );
  const c = m.get(G1)!;
  assert.equal(c.timeout, 1);
  assert.equal(c.failed, 3);
  assert.equal(c.kinds.timeout, 1);
  assert.equal(c.kinds.policy_refused, 1);
});

// 钟拨到同口径起记日 (2026-12-27) 之后, 上一个 3 天整段落在同口径的天里
function clockAt(t: number): number {
  const real = Date.now;
  Date.now = () => t;
  after(() => void (Date.now = real));
  return t;
}

test("每日汇总 (#1736): 读统计时补记 6 天前到前天, 给上一个 3 天与可比结论; 再读不重写", async () => {
  const s = setup();
  const now = clockAt(Date.UTC(2027, 0, 10, 12));
  // 上一个 3 天: 4 次派活 3 次完成; 近 3 天: 2 次派活 1 次完成 1 次超时
  for (let i = 0; i < 3; i++) s.put(G1, "a", "replied", now - 4 * DAY - i * 60 * MIN, now - 4 * DAY - i * 60 * MIN + MIN);
  s.put(G1, "a", "failed", now - 5 * DAY, now - 5 * DAY + MIN, "网络断了");
  s.put(G1, "a", "replied", now - DAY, now - DAY + MIN);
  s.put(G1, "a", "failed", now - 2 * MIN, now - MIN, BRIDGE_REASON.stalled);
  const out = await get(s.t.core, { owner: true });
  assert.deepEqual(out.totals && { sent: out.totals.sent, done: out.totals.done, timeout: out.totals.timeout }, { sent: 2, done: 1, timeout: 1 });
  assert.deepEqual(out.prev && { sent: out.prev.sent, done: out.prev.done, failed: out.prev.failed }, { sent: 4, done: 3, failed: 1 });
  assert.equal(out.quant?.[0]?.key, "doneRate");
  // #2041: 分子分母同屏; 两期派活都不到 20 次, 样本太少不下结论
  assert.equal(out.quant![0]!.text, "完成率 50.0% (1 次完成 / 2 次派活), 上一个 3 天 75.0% (3 次完成 / 4 次派活), 样本太少 (分母不到 20), 不下结论");
  assert.equal(out.quant![0]!.verdict, "none");
  const n = s.t.sql.exec<{ n: number }>("SELECT count(*) AS n FROM quant_day").one().n;
  assert.equal(n, 5);
  await get(s.t.core, { owner: true });
  assert.equal(s.t.sql.exec<{ n: number }>("SELECT count(*) AS n FROM quant_day").one().n, 5);
});

test("同口径 (#1736 二期): 起记日 2026-12-27 前的天不记不当基准, 结论写哪天起有对照", async () => {
  const s = setup();
  const now = clockAt(Date.UTC(2026, 11, 29, 12));
  s.put(G1, "a", "replied", now - 4 * DAY, now - 4 * DAY + MIN);
  s.put(G1, "a", "replied", now - DAY, now - DAY + MIN);
  const out = await get(s.t.core, { owner: true });
  assert.equal(out.prev, undefined);
  assert.equal(out.quant![0]!.text, `完成率 100.0% (1 次完成 / 1 次派活), ${QUANT_NO_BASE}`);
  assert.match(QUANT_NO_BASE, /每日汇总 2026-12-27 起记\), 2027-01-02 起有对照$/);
  assert.equal(s.t.sql.exec<{ n: number }>("SELECT count(*) AS n FROM quant_day").one().n, 1, "只记了 12-27");
});

test("吊销的令牌 (#1736 二期): 每天清理不删它的转发行, 近 3 天计数与每日汇总不缩水; 排队行落定成失败", async () => {
  const s = setup();
  const now = clockAt(Date.UTC(2027, 0, 10, 12));
  s.ctx.store.prune(now); // 上线前孤儿行的一次性整表扫 (线上早已扫过) 先跑掉
  s.put(G1, "tmp", "replied", now - 4 * DAY, now - 4 * DAY + MIN);
  s.put(G1, "tmp", "failed", now - DAY, now - DAY + MIN, BRIDGE_REASON.stalled);
  s.put(G1, "tmp", "queued", now - MIN, 0);
  const before = await get(s.t.core, { owner: true });
  s.t.sql.exec("INSERT INTO ctx_gone (gid) VALUES ('tmp')");
  s.ctx.store.prune(now);
  const out = await get(s.t.core, { owner: true });
  assert.deepEqual({ ...out.totals, failed: 0 }, { ...before.totals, failed: 0 });
  assert.equal(out.totals!.failed, 1, "排队行落定成失败");
  assert.deepEqual(out.prev, before.prev);
  assert.equal(out.totals!.timeout, 1);
  assert.equal(s.t.sql.exec("SELECT 1 FROM ctx_bridge WHERE gid = 'tmp'").toArray().length, 3, "一行都不删");
});

test("人员池近 3 天没接成 (#1736 二期): 按派活人筛行认人不靠此刻的令牌表, 令牌吊销清理后这人的没接成照算", async () => {
  const s = setup();
  const now = Date.now();
  s.ctx.store.prune(now); // 上线前孤儿行的一次性整表扫 (线上早已扫过) 先跑掉
  const r = await s.ctx.store.issue(BOB, { kind: "local", name: "临时", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: DAY } as never);
  const gid = r.grant.id;
  s.put(G1, gid, "failed", now - DAY, now - DAY + MIN, "没额度");
  s.put(G1, gid, "failed", now - 2 * MIN, now - MIN, BRIDGE_REASON.stalled);
  const mine = (gid2: string) => grantOwnerOf(s.t.core, gid2) === BOB;
  const before = failWindow(s.t.core, () => true, now, mine).win.total;
  assert.equal(before, 2);
  assert.ok(s.ctx.store.revoke(BOB, gid));
  s.ctx.store.prune(now);
  assert.equal(failWindow(s.t.core, () => true, now, mine).win.total, before, "吊销清理后不缩水");
});
