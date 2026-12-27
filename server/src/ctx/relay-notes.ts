import { CTX_RELAY_READ_Q_MAX, CTX_RELAY_READ_ROOMS_MAX, type CtxGrant, type CtxRelayNote } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { ctxRooms } from "./access";
import { WHAT_READ } from "./read";
import { searchWhat } from "./search";
import { WHAT_TOPIC } from "../topic/api";

// 读副本命中有任务群的读, 让 CF 照记跨群读 (#1529, #1557)。#2109: 除了每次一帧的 ctx_relay_read (旧 hxoad),
// 新 hxoad 把这些读攒进每令牌每分钟一帧的 ctx_relay_quota.notes, 每条带读的时刻, 这里照那个时刻记 (不晚于收到时, 不早于 NOTE_BACK_MS 前)。
export const NOTE_BACK_MS = 5 * 60_000;
// 一帧最多认这么多条读
export const CTX_RELAY_NOTES_MAX = 200;

type Note = Partial<Pick<CtxRelayNote, "what" | "q" | "rooms" | "at">>;

/** 读的种类: 搜索按词归类, 单个议题, 群尾巴; 认不出的 (或词超长) 返回 null。 */
function whatOf(f: Note): string | null {
  if ((f.q?.length ?? 0) > CTX_RELAY_READ_Q_MAX) return null;
  return f.what === "search" && typeof f.q === "string" ? searchWhat(f.q) : f.what === "topic" ? WHAT_TOPIC : f.what === "messages" ? WHAT_READ : null;
}

/** 记这一批读: 任务群按此刻算 (同直接读); 只认这把令牌读得到的群, 每条群数有上限; 认不出的条目丢掉。 */
export async function noteRelayReads(core: Core, g: CtxGrant, notes: readonly Note[], now = Date.now()): Promise<void> {
  const ok = notes.slice(0, CTX_RELAY_NOTES_MAX).flatMap((n) => {
    const what = n && Array.isArray(n.rooms) ? whatOf(n) : null;
    return what ? [{ what, rooms: n.rooms!, at: typeof n.at === "number" ? Math.min(now, Math.max(now - NOTE_BACK_MS, n.at)) : now }] : [];
  });
  if (!ok.length) return;
  const tasks = await core.ctx.store.activeRooms(g.id, now, (seq) => core.store.tsAt(seq));
  const rooms = new Set(ctxRooms(core, g));
  for (const n of ok)
    for (const room of n.rooms.slice(0, CTX_RELAY_READ_ROOMS_MAX)) {
      if (typeof room !== "string" || !rooms.has(room) || tasks.includes(room)) continue;
      for (const t of tasks) core.ctx.readLog.note(g.id, t, room, n.what, "", n.at);
    }
}
