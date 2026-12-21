import { useSyncExternalStore } from "react";

// 信息流的视图状态记在查询串 (#874, 切点 ui.feed.filter): ?fch=<频道, 即本群标签 id; 不写是 推荐>&fsel=fav|seen (收藏 / 看过)&fv=chat (同一个群切到聊天);
// 刷新与发链接都能还原; 换频道不进历史
export const FEED_PICKS = ["fav", "seen"] as const;
export type FeedPick = (typeof FEED_PICKS)[number];
export type FeedMode = "feed" | "chat";
/** 页头分段 (两种视图同一份): 信息流 | 聊天 */
export const FEED_MODES: [FeedMode, string][] = [
  ["feed", "信息流"],
  ["chat", "聊天"],
];
export type FeedFilter = { channel: string | null; pick: FeedPick | null; mode: FeedMode };
const P_CHANNEL = "fch";
const P_PICK = "fsel";
const P_MODE = "fv";
const CHAT = "chat";
const URL_EVENT = "aioa:feed-filter";

const read = (): string => {
  const q = new URLSearchParams(location.search);
  return [q.get(P_CHANNEL) ?? "", q.get(P_PICK) ?? "", q.get(P_MODE) ?? ""].join("\n");
};
const onUrl = (fn: () => void) => {
  window.addEventListener("popstate", fn);
  window.addEventListener(URL_EVENT, fn);
  return () => {
    window.removeEventListener("popstate", fn);
    window.removeEventListener(URL_EVENT, fn);
  };
};

export function useFeedFilter(): FeedFilter & { set: (p: Partial<FeedFilter>) => void } {
  const [c, p, m] = useSyncExternalStore(onUrl, read).split("\n");
  const pick = (FEED_PICKS as readonly string[]).includes(p ?? "") ? (p as FeedPick) : null;
  const cur: FeedFilter = { channel: c || null, pick, mode: m === CHAT ? "chat" : "feed" };
  const set = (next: Partial<FeedFilter>): void => {
    const n = { ...cur, ...next };
    const url = new URL(location.href);
    const put = (name: string, v: string | null) => (v ? url.searchParams.set(name, v) : url.searchParams.delete(name));
    put(P_CHANNEL, n.channel);
    put(P_PICK, n.pick);
    put(P_MODE, n.mode === "chat" ? CHAT : null);
    history.replaceState(history.state, "", url);
    window.dispatchEvent(new Event(URL_EVENT));
  };
  return { ...cur, set };
}
