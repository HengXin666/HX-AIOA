// 未读分隔线与 "n 条新消息" 浮条的纯逻辑 (#399): 群聊按打开时的已读位置算, 自己发的与撤回的不算

// 一条消息在这里只看这三样; gone 是撤回或删除的墓碑
export type SeenItem = { seq: number; mine: boolean; gone?: boolean };
// first: 第一条未读的 seq (分隔线画在它前面), 只在它已经取到本地时有; loaded: 本地有已读位置那条或更早的 (seq 全局递增, 不连续), 或没有更早的了
export type UnreadState = { count: number; first?: number; loaded: boolean };

const counts = (m: SeenItem, after: number) => m.seq > after && !m.mine && !m.gone;

/** 打开会话时的未读: read 是打开前的已读 seq, more 是服务端还有更早的页。 */
export function unreadState(items: SeenItem[], read: number, more: boolean): UnreadState {
  const fresh = items.filter((m) => counts(m, read));
  const loaded = !more || (items[0]?.seq ?? Number.MAX_SAFE_INTEGER) <= read;
  return { count: fresh.length, loaded, ...(loaded && fresh[0] ? { first: fresh[0].seq } : {}) };
}

/** 离开底部后别人新发了几条。 */
export function newSince(items: SeenItem[], seen: number): number {
  return items.reduce((n, m) => n + Number(counts(m, seen)), 0);
}

/** 底部浮条: 有新消息时报条数, 否则只是回到最新。 */
export function belowLabel(fresh: number, latest: string): string {
  return fresh > 0 ? `${fresh} 条新消息` : latest;
}

/** 顶部浮条: 未读开头还没取到时条数只是下限。 */
export function aboveLabel(s: UnreadState): string {
  return `${s.count}${s.loaded ? "" : "+"} 条未读`;
}
