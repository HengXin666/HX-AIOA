import type { Envelope } from "@hx-aioa/protocol";
import { HISTORY_MAX_LIMIT } from "./constants";
import type { Core } from "./core";
import { ownerFeed } from "./room-access";

// 重连补拉 (#531): since 之后只补 HISTORY_MAX_LIMIT 条 (上限不改), 多取 1 条判断补没补全;
// 补不全时 welcome 带 trunc, 客户端把已加载的会话标未同步并重拉, 不再静默缺消息
export type Backlog = { evs: Envelope[]; trunc: boolean };

const cut = (raw: Envelope[]): { evs: Envelope[]; trunc: boolean } => ({ evs: raw.slice(0, HISTORY_MAX_LIMIT), trunc: raw.length > HISTORY_MAX_LIMIT });

/** 主人: since 之后全库按 seq 升序最多 HISTORY_MAX_LIMIT 条; resync (墓碑已清) 取最近一批, 截断由 resync 自己表达。 */
export async function ownerBacklog(core: Core, since: number, resync: boolean): Promise<Backlog> {
  if (resync) return { evs: ownerFeed(core, await core.store.latest(HISTORY_MAX_LIMIT)), trunc: false };
  const { evs, trunc } = cut(await core.store.since(since, HISTORY_MAX_LIMIT + 1));
  return { evs: ownerFeed(core, await core.store.withCards(evs, since)), trunc };
}

/** 子号: 只补自己所在群的。 */
export async function memberBacklog(core: Core, uid: string, since: number, resync: boolean): Promise<Backlog> {
  const grps = core.rooms.roomsOf(uid).map((m) => m.grp);
  if (resync) return { evs: await core.store.recentIn(grps, HISTORY_MAX_LIMIT), trunc: false };
  const { evs, trunc } = cut(await core.store.sinceIn(grps, since, HISTORY_MAX_LIMIT + 1));
  return { evs: await core.store.withCards(evs, since, grps), trunc };
}
