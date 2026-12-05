import { UNREAD_COUNT_MAX } from "@hx-aioa/protocol";

// 未读条数只在这里算 (#439): 本地取到的加服务端报的页前条数; 会话列表角标与会话内浮条都用它
// 一条消息在这里只看这三样; gone 是撤回或删除的墓碑
export type SeenItem = { seq: number; mine: boolean; gone?: boolean };
// 服务端按已读位置 after 数的: 本地最早一条之前还有 n 条未读 (ChatPage.unreadBefore)
export type UnreadGap = { after: number; n: number };
// first: 第一条未读的 seq (分隔线画在它前面), 只在它已经取到本地时有; loaded: 本地有已读位置那条或更早的 (seq 全局递增, 不连续), 或没有更早的了; exact: count 是准数, 否则只是下限
export type UnreadState = {
  count: number;
  first?: number;
  loaded: boolean;
  exact: boolean;
};

export const seenOf = (m: { seq: number; by?: string; deleted?: unknown }, me: string | undefined): SeenItem => ({
  seq: m.seq,
  mine: Boolean(me && m.by === me),
  gone: m.deleted !== undefined,
});
export const isUnread = (m: SeenItem, after: number): boolean => m.seq > after && !m.mine && !m.gone;

/** read: 已读 seq; more: 服务端还有更早的页; gap: 服务端报的页前未读, 只认按同一个已读位置数的。 */
export function unreadState(items: SeenItem[], read: number, more: boolean, gap?: UnreadGap): UnreadState {
  const fresh = items.filter((m) => isUnread(m, read));
  const loaded = !more || (items[0]?.seq ?? Number.MAX_SAFE_INTEGER) <= read;
  if (loaded)
    return {
      count: fresh.length,
      loaded,
      exact: true,
      ...(fresh[0] ? { first: fresh[0].seq } : {}),
    };
  const known = gap?.after === read ? gap.n : undefined;
  return {
    count: fresh.length + (known ?? 0),
    loaded,
    exact: known !== undefined && known < UNREAD_COUNT_MAX,
  };
}
