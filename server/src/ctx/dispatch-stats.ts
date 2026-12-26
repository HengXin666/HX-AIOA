import { DISPATCH_STATS_WINDOW_MS, PATH_DISPATCH_STATS, dispatchStatsCount, type RoomDispatchStats, type DispatchStatsRow } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, GET } from "../constants";
import { type Core, ROOM, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { roleIn } from "../room-access";
import { errCtxPermMissing } from "./constants";
import { aop } from "../aop/run";
import { guardedReader } from "./read";
import type { CtxReq } from "./route";

// 按群调度统计 (#1159): 读时算, 一条 SQL 只走两个已有部分索引 (近 3 天落定的走 ctx_bridge_settled, 此刻开着的走 ctx_bridge_gopen), 不建表不加写入
// 落定的 done >= at, 所以 "窗口内派出且已落定" 都在 done > since 里
const OPEN = new Set(["forwarded", "watching", "queued"]);
export const ROWS_SQL = `SELECT room, gid, seq, state, at, done FROM ctx_bridge INDEXED BY ctx_bridge_settled WHERE state IN ('replied', 'failed') AND done > ? AND at > ?
  UNION ALL SELECT room, gid, seq, state, at, done FROM ctx_bridge INDEXED BY ctx_bridge_gopen WHERE state IN ('forwarded', 'watching', 'queued')`;

/** 切点 dispatch.stats.read 的 core:bridge-window: 上面一条 SQL, 按群归总 (协议 dispatchStatsCount); 名字取群标题。 */
async function load(core: Core, x: { uid: string; since: number; now: number }): Promise<RoomDispatchStats> {
  // 叠上桥接叠层 (#1648): 库里 forwarded 实际已落定的按落定算, 窗口同上面 SQL
  const rows = core.ctx.store.sql.exec<DispatchStatsRow & { gid: string; seq: number }>(ROWS_SQL, x.since, x.since).toArray().map((r) => core.ctx.store.vp.over(r as never) as DispatchStatsRow).filter((r) => OPEN.has(r.state) || (r.done > x.since && r.at > x.since));
  const rooms = [...dispatchStatsCount(rows, x.since, x.now)].map(([room, c]) => ({ room, name: core.chats.chat(room)?.title || room, ...c }));
  rooms.sort((a, b) => b.sent - a.sent || b.running - a.running || a.name.localeCompare(b.name));
  return { since: x.since, now: x.now, windowMs: DISPATCH_STATS_WINDOW_MS, rooms };
}

/** 先过切点 (插件可改口径或加列), 再按看的人能看哪些群收窄: 切面拿到全量, 出口只给看得到的群。 */
async function statsFor(core: Core, uid: string, sees: (room: string) => boolean, now = Date.now()): Promise<RoomDispatchStats> {
  const out = await aop.run(core, "dispatch.stats.read", { uid, since: now - DISPATCH_STATS_WINDOW_MS, now }, (x) => load(core, x));
  return { ...out, rooms: out.rooms.filter((r) => sees(r.room)) };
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
