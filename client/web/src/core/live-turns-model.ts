import { liveTurnsApply, liveTurnsMerge, parseTurnFrame, type Envelope, type LiveTurn } from "@hx-aioa/protocol";

// 进行中的回合卡 (#22166) 的纯逻辑: 临时帧 turn / turn_gone 按群收进表; 画法 (主人定 2026-12-26 "首段插 1 行把位置定住"):
// 已加载的消息里有同 key 或同 id 的那条 (首段插进 ev 的), 临时卡原地盖在它上面 (位置不变); 还没有的 (首段之前) 画在最后; 那条落定或撤回了以它为准。议题里的不进群流
export type LiveMap = ReadonlyMap<string, readonly LiveTurn[]>;

/** 收一帧: 认得的 turn / turn_gone 返回新表, 别的帧返回 null。 */
export function liveFrame(cur: LiveMap, f: Record<string, unknown>): Map<string, LiveTurn[]> | null {
  const x = parseTurnFrame(f);
  if (!x) return null;
  const next = new Map(cur as Map<string, LiveTurn[]>);
  const list = liveTurnsApply(cur.get(x.channel) ?? [], x);
  if (list.length) next.set(x.channel, list);
  else next.delete(x.channel);
  return next;
}

/** 合并后的消息: items 是已加载的消息, 有进行中临时卡的那条换成临时卡此刻的样子 (同 seq, 同位置); tail 是要画在最后的临时卡 (消息形状, seq 为 0)。topic 不给是群流 (发进议题的尾巴不画), 给了只要这个议题的。 */
export function liveMerge<M extends Envelope>(list: readonly LiveTurn[] | undefined, loaded: readonly M[], topic?: number): { items: readonly M[]; tail: M[] } {
  if (!list?.length) return { items: loaded, tail: [] };
  const { over, tail } = liveTurnsMerge(list, loaded);
  const items = over.size ? loaded.map((m) => (over.get(m.id) as M | undefined) ?? m) : loaded;
  return { items, tail: tail.map((t) => t.ev as M).filter((ev) => ev.kind !== "metric" && ev.topic === topic) };
}

/** 要画在最后的临时卡 (还没有同 key 或同 id 的消息)。 */
export const liveShown = (list: readonly LiveTurn[] | undefined, loaded: readonly Envelope[], topic?: number): Envelope[] => liveMerge(list, loaded, topic).tail;
