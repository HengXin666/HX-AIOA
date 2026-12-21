import type { StatActionItem } from "@hx/ui/ui/stat-actions";
import { Bookmark, MessageSquare, ThumbsUp } from "lucide-react";
import { cardTime, type FeedEntry } from "../../../core/feed-items";
import { feedSignals } from "../../../core/feed-signals";
import type { Message } from "../../../core/chats";
import { SenderAvatar } from "../SenderCard";
import { talkOf } from "./FeedDetail";
import type { FeedActions } from "./feed-actions";

// 文章流与阅读页共用的小件 (#896): 作者行, 计数 (赞同 / 群里 / 收藏), 正文里的图
// 赞同就是反馈标记 "有用" (告诉推送 Agent 这篇有用), 只显示自己按没按, 不做全群计数; 群里 = 本群引用这篇的消息条数
const IMG_RE = /!\[[^\]]*\]\(\s*<?(https:[^)\s>]+)/g;
const AVATAR_PX = 24;

/** 正文里的 https 图片, 按出现顺序。 */
export const articleImages = (md: string): string[] => [...md.matchAll(IMG_RE)].map((m) => m[1]!);

/** 这篇是哪条推送消息带来的 (作者头像, 引用发言都挂在它上面)。 */
export const batchOf = (e: Pick<FeedEntry, "seq">, msgs: Message[]): Message | undefined => msgs.find((m) => m.seq === e.seq);

/** 一批推送里不止这一篇时, 聊这篇的消息第一行要带标题 (同短讯详情)。 */
export const singleIn = (e: FeedEntry, all: FeedEntry[]): boolean => all.filter((x) => x.seq === e.seq).length <= 1;

export function articleByline(e: FeedEntry, batch: Message | undefined) {
  return {
    avatar: batch ? <SenderAvatar m={batch} mine={false} name={e.source} size={AVATAR_PX} /> : undefined,
    name: e.source,
    meta: [`整理自 ${e.site || e.source}`, cardTime(e.time)],
  };
}

export const readText = (minutes: number) => `${minutes} 分钟读完`;

/** 计数一组: 赞同 (有用), 群里 N 条 (点了去聊), 收藏。 */
export function articleStats({ channel, e, msgs, single, act, onTalk }: { channel: string; e: FeedEntry; msgs: Message[]; single: boolean; act: FeedActions; onTalk: () => void }): StatActionItem[] {
  const f = feedSignals.get(channel, e.key);
  return [
    { key: "up", icon: <ThumbsUp />, label: "赞同", pressed: f.label === "useful", onPressedChange: () => act.toggleLabel(e.key, "useful") },
    { key: "talk", icon: <MessageSquare />, label: "群里", count: talkOf(e, msgs, single).length, unit: "条", onClick: onTalk },
    { key: "fav", icon: <Bookmark />, label: "收藏", pressed: f.state === "fav", onPressedChange: () => act.toggleState(e.key, "fav") },
  ];
}
