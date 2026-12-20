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

// 切点 ui.chat.view.switch 的 core: (#851): 信息流群是群的一个视图, 页头分段 信息流 | 聊天; 看板是 #/chat/<群>, 聊天是 #/chat/<群>/talk[/<seq>]
// 入参: 群的 view, 地址; 结果: 有哪些视图与当前是哪个; 插件可加视图或短路成只要聊天
export const FEED_TALK = "talk";
export type ChatViewId = "feed" | "chat";
export const CHAT_VIEWS: { value: ChatViewId; label: string }[] = [
  { value: "feed", label: "信息流" },
  { value: "chat", label: "聊天" },
];
export const chatViewOf = (view: string | undefined, loc: Loc): ChatViewId | null => (view === "feed" ? (loc.path[1] === FEED_TALK ? "chat" : "feed") : null);
export const openChatView = (channel: string, v: ChatViewId): void => (v === "chat" ? nav("chat", channel, FEED_TALK) : nav("chat", channel));
