import { nav, type Loc } from "../app/router";

// 切点 ui.feed.expand 的 core: 实现 (#666): 信息流条目展开 / 收起记在地址 #/chat/<群>/<条目 id>, 刷新, 前进后退, 发链接都回到同一状态;
// 入参: 群, 条目 id, 展开与否; 结果: 地址变化 (哪条展开由 feedExpandedKey 从地址读回)。插件可改去向 (如展开到右栏) 或短路
export type FeedExpand = { channel: string; key: string; open: boolean };

export function feedExpand({ channel, key, open }: FeedExpand): void {
  if (open) nav("chat", channel, key);
  else nav("chat", channel);
}

/** 地址里展开的那一条; 没有就是全部收起。 */
export const feedExpandedKey = (loc: Loc): string | undefined => loc.path[1];
