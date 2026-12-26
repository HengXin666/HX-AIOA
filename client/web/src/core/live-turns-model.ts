import { liveTurnsApply, liveTurnsShown, parseTurnFrame, type Envelope, type LiveTurn } from "@hx-aioa/protocol";

// 进行中的回合卡 (#22166) 的纯逻辑: 临时帧 turn / turn_gone 按群收进表, 画哪些 (ev 里已有同 key 或同 id 的那条为准, 议题里的不进群流)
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

/** 要画在最后的临时卡 (消息形状, seq 为 0): 已加载的消息里有同 key 或同 id 的不画; topic 不给是群流 (发进议题的不画), 给了只要这个议题的。 */
export function liveShown(list: readonly LiveTurn[] | undefined, loaded: readonly Envelope[], topic?: number): Envelope[] {
  return list?.length ? liveTurnsShown(list, loaded).map((t) => t.ev).filter((ev) => ev.kind !== "metric" && ev.topic === topic) : [];
}
