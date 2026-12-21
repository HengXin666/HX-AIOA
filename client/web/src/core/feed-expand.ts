import { link, nav, type Loc } from "../app/router";

// 切点 ui.feed.expand 的 core: 实现 (#666): 信息流条目展开 / 收起记在地址 #/chat/<群>/<条目 id>, 刷新, 前进后退, 发链接都回到同一状态;
// 入参: 群, 条目 id, 展开与否; 结果: 地址变化 (哪条展开由 feedExpandedKey 从地址读回)。插件可改去向 (如展开到右栏) 或短路
export type FeedExpand = { channel: string; key: string; open: boolean };

export function feedExpand({ channel, key, open }: FeedExpand): void {
  if (open) nav("chat", channel, key);
  else nav("chat", channel);
}

// 阅读页 (#896, 切点 ui.feed.reader): #/chat/<群>/article/<条目 id>, 刷新, 前进后退, 发链接都回到同一篇
export const ARTICLE_SEG = "article";

/** 地址里展开的那一条短讯; 阅读页与没展开都是 undefined。 */
export const feedExpandedKey = (loc: Loc): string | undefined => (loc.path[1] === ARTICLE_SEG ? undefined : loc.path[1]);

/** 地址里在读的那篇文章。 */
export const feedArticleKey = (loc: Loc): string | undefined => (loc.path[1] === ARTICLE_SEG ? loc.path[2] : undefined);

/** 一篇文章的地址: 墙上文章卡与文章流的一行都是真链接, 中键能开新标签页 (ui.nav.link)。 */
export const feedReadHref = (channel: string, key: string): string => link("chat", channel, ARTICLE_SEG, key);

/** 打开一篇文章 (进历史, 返回键回到信息流)。 */
export const feedRead = (channel: string, key: string): void => nav("chat", channel, ARTICLE_SEG, key);
