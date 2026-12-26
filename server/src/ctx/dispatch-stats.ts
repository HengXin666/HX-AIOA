import { DISPATCH_DAY_WIDTH, DISPATCH_STATS_WINDOW_MS, PATH_DISPATCH_STATS, QUANT_DAY_MS, dispatchDayBody, dispatchQuant, dispatchStatsCount, dispatchTotals, dispatchTotalsOf, quantHourFloor, quantSum, type RoomDispatchStats, type DispatchStatsRow } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, GET } from "../constants";
import { type Core, ROOM, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { roleIn } from "../room-access";
import { errCtxPermMissing } from "./constants";
import { aop } from "../aop/run";
import { guardedReader } from "./read";
import type { CtxReq } from "./route";
import { dayStartOf, hasQuantDay, putQuantDay, quantDays } from "./quant-day";

// 按群调度统计 (#1159): 读时算, 一条 SQL 只走两个已有部分索引 (近 3 天落定的走 ctx_bridge_settled, 此刻开着的走 ctx_bridge_gopen), 不建表不加写入
// 落定的 done >= at, 所以 "窗口内派出且已落定" 都在 done > since 里
const OPEN = new Set(["forwarded", "watching", "queued"]);
export const ROWS_SQL = `SELECT room, gid, seq, state, at, done, reason FROM ctx_bridge INDEXED BY ctx_bridge_settled WHERE state IN ('replied', 'failed') AND done > ? AND at > ?
  UNION ALL SELECT room, gid, seq, state, at, done, reason FROM ctx_bridge INDEXED BY ctx_bridge_gopen WHERE state IN ('forwarded', 'watching', 'queued')`;
// 每日汇总 (#1736): 一天派出的行, 同样只走两个部分索引; 过完一天以上才记 (开着的都已落定或超时), 往回补到转发行还留着的 6 天前
const DAY_SQL = `SELECT room, gid, seq, state, at, done, reason FROM ctx_bridge INDEXED BY ctx_bridge_settled WHERE state IN ('replied', 'failed') AND done >= ? AND at >= ? AND at < ?
  UNION ALL SELECT room, gid, seq, state, at, done, reason FROM ctx_bridge INDEXED BY ctx_bridge_gopen WHERE state IN ('forwarded', 'watching', 'queued') AND at >= ? AND at < ?`;
const SETTLE_DAYS = 2;
const BACK_DAYS = 6;
type Loaded = RoomDispatchStats & { prevRooms?: Record<string, number[]> };

/** 补记每日汇总: 缺哪天记哪天, 已有的不读不写; 读统计与每天的 cron 都调。 */
export function dispatchDaysFill(core: Core, now = Date.now()): void {
  const sql = core.ctx.store.sql;
  const today = dayStartOf(now);
  for (let i = BACK_DAYS; i >= SETTLE_DAYS; i--) {
    const d = today - i * QUANT_DAY_MS;
    if (hasQuantDay(sql, "dispatch", d)) continue;
    const e = d + QUANT_DAY_MS;
    const vp = core.ctx.store.vp; // 库里没有的登记行 (#1869) 按同样的条件并上
    const rows = [...sql.exec<DispatchStatsRow>(DAY_SQL, d, d, e, d, e).toArray(), ...vp.freshBase().filter((r) => r.at >= d && r.at < e && (OPEN.has(r.state) || ((r.state === "replied" || r.state === "failed") && r.done >= d)))].map((r) => vp.over(r as never) as DispatchStatsRow);
    putQuantDay(sql, "dispatch", d, dispatchDayBody(rows, d, now));
  }
}

/** 上一个 3 天 (按整点): 每群一个计数数组; 涉及的天没记全就不给。 */
function prevOf(core: Core, since: number): Record<string, number[]> | undefined {
  const to = quantHourFloor(since);
  const from = to - DISPATCH_STATS_WINDOW_MS;
  const { days, complete } = quantDays(core.ctx.store.sql, "dispatch", from, to);
  if (!complete) return undefined;
  const rooms = new Set(days.flatMap((d) => Object.keys(d.body)));
  return Object.fromEntries([...rooms].map((room) => [room, quantSum(days, from, to, DISPATCH_DAY_WIDTH, (r) => r === room)]));
}

/** 切点 dispatch.stats.read 的 core:bridge-window: 上面一条 SQL, 按群归总 (协议 dispatchStatsCount); 名字取群标题。 */
async function load(core: Core, x: { uid: string; since: number; now: number }): Promise<Loaded> {
  // 叠上桥接叠层 (#1648): 库里 forwarded 实际已落定的按落定算, 窗口同上面 SQL
  const rows = [...core.ctx.store.sql.exec<DispatchStatsRow & { gid: string; seq: number }>(ROWS_SQL, x.since, x.since).toArray(), ...core.ctx.store.vp.freshBase().filter((r) => OPEN.has(r.state) || (r.done > x.since && r.at > x.since))].map((r) => core.ctx.store.vp.over(r as never) as DispatchStatsRow).filter((r) => OPEN.has(r.state) || (r.done > x.since && r.at > x.since));
  const rooms = [...dispatchStatsCount(rows, x.since, x.now)].map(([room, c]) => ({ room, name: core.chats.chat(room)?.title || room, ...c }));
  rooms.sort((a, b) => b.sent - a.sent || b.running - a.running || a.name.localeCompare(b.name));
  dispatchDaysFill(core, x.now);
  const prevRooms = prevOf(core, x.since);
  return { since: x.since, now: x.now, windowMs: DISPATCH_STATS_WINDOW_MS, rooms, ...(prevRooms ? { prevRooms } : {}) };
}

/** 先过切点 (插件可改口径或加列), 再按看的人能看哪些群收窄: 切面拿到全量, 出口只给看得到的群。 */
async function statsFor(core: Core, uid: string, sees: (room: string) => boolean, now = Date.now()): Promise<RoomDispatchStats> {
  const { prevRooms, ...out }: Loaded = await aop.run(core, "dispatch.stats.read", { uid, since: now - DISPATCH_STATS_WINDOW_MS, now }, (x) => load(core, x));
  const rooms = out.rooms.filter((r) => sees(r.room));
  const totals = dispatchTotals(rooms);
  const prev = prevRooms ? dispatchTotalsOf(Object.entries(prevRooms).filter(([room]) => sees(room)).reduce((t, [, v]) => t.map((n, i) => n + (v[i] ?? 0)), new Array<number>(DISPATCH_DAY_WIDTH).fill(0))) : undefined;
  return { ...out, rooms, totals, ...(prev ? { prev } : {}), quant: dispatchQuant(totals, prev) };
}

/** GET /api/v1/dispatch/stats: 主人看得到的群全给, 普通成员只给自己在的群。 */
export const DISPATCH_STATS_ROUTES: Route[] = [
  route(GET, PATH_DISPATCH_STATS, ROOM, async ({ core, who }) => json(await statsFor(core, who.owner ? core.users.ownerId() : (who.member?.user.id ?? ""), (room) => roleIn(core, who, room) !== null))),
];

/** GET /api/v1/ctx/dispatch/stats: 外接令牌 (要 read) 只给它读得到的群, 用于取证与对账。 */
export async function ctxDispatchStats(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const rd = await guardedReader(c);
  return json(await statsFor(c.core, c.grant.uid, (room) => rd.sees(room)));
}
