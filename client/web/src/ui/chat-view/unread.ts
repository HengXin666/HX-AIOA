import { isUnread, type SeenItem, type UnreadState } from "../../core/unread";

// "n 条新消息" 浮条与顶部 "n 条未读" 的文案; 条数的算法在 core/unread.ts

/** 离开底部后别人新发了几条。 */
export function newSince(items: SeenItem[], seen: number): number {
  return items.reduce((n, m) => n + Number(isUnread(m, seen)), 0);
}

/** 底部浮条: 有新消息时报条数, 否则只是回到最新。 */
export function belowLabel(fresh: number, latest: string): string {
  return fresh > 0 ? `${fresh} 条新消息` : latest;
}

/** 顶部浮条: 服务端也数不出准数时条数只是下限。 */
export function aboveLabel(s: UnreadState): string {
  return `${s.count}${s.exact ? "" : "+"} 条未读`;
}
