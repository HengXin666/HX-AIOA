import { useSyncExternalStore } from "react";

// 信息流的视图筛选记在查询串 (#678): ?ftab=today|all|fav|used|noise&fkind=<类别>&flive=1, 刷新与发链接都能还原; 换筛选不进历史
export const FEED_TABS = ["today", "all", "fav", "used", "noise"] as const;
export type FeedTab = (typeof FEED_TABS)[number];
export type FeedFilter = { tab: FeedTab; kind: string | null; live: boolean };
const P_TAB = "ftab";
const P_KIND = "fkind";
const P_LIVE = "flive";
const URL_EVENT = "aioa:feed-filter";

const read = (): string => {
  const q = new URLSearchParams(location.search);
  return [q.get(P_TAB) ?? "", q.get(P_KIND) ?? "", q.get(P_LIVE) ?? ""].join("\n");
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
  const [t, k, l] = useSyncExternalStore(onUrl, read).split("\n");
  const tab = (FEED_TABS as readonly string[]).includes(t ?? "") ? (t as FeedTab) : "today";
  const cur: FeedFilter = { tab, kind: k || null, live: l === "1" };
  const set = (p: Partial<FeedFilter>): void => {
    const n = { ...cur, ...p };
    const url = new URL(location.href);
    const put = (name: string, v: string | null) => (v ? url.searchParams.set(name, v) : url.searchParams.delete(name));
    put(P_TAB, n.tab === "today" ? null : n.tab);
    put(P_KIND, n.kind);
    put(P_LIVE, n.live ? "1" : null);
    history.replaceState(history.state, "", url);
    window.dispatchEvent(new Event(URL_EVENT));
  };
  return { ...cur, set };
}
