import { useSyncExternalStore } from "react";

// 信息流的视图状态记在查询串 (#678 #732): ?ftab=today|all|fav|used|noise&fkind=<类别>&flive=1, 顺便看看展开 &faside=1, 展开依据的条目 &frel=<条目>; 刷新与发链接都能还原; 换筛选不进历史
export const FEED_TABS = ["today", "all", "fav", "used", "noise"] as const;
export type FeedTab = (typeof FEED_TABS)[number];
export type FeedFilter = { tab: FeedTab; kind: string | null; live: boolean; aside: boolean; rel: string | null };
const P_TAB = "ftab";
const P_KIND = "fkind";
const P_LIVE = "flive";
const P_ASIDE = "faside";
const P_REL = "frel";
const ON = "1";
const URL_EVENT = "aioa:feed-filter";

const read = (): string => {
  const q = new URLSearchParams(location.search);
  return [q.get(P_TAB) ?? "", q.get(P_KIND) ?? "", q.get(P_LIVE) ?? "", q.get(P_ASIDE) ?? "", q.get(P_REL) ?? ""].join("\n");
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
  const [t, k, l, a, r] = useSyncExternalStore(onUrl, read).split("\n");
  const tab = (FEED_TABS as readonly string[]).includes(t ?? "") ? (t as FeedTab) : "today";
  const cur: FeedFilter = { tab, kind: k || null, live: l === ON, aside: a === ON, rel: r || null };
  const set = (p: Partial<FeedFilter>): void => {
    const n = { ...cur, ...p };
    const url = new URL(location.href);
    const put = (name: string, v: string | null) => (v ? url.searchParams.set(name, v) : url.searchParams.delete(name));
    put(P_TAB, n.tab === "today" ? null : n.tab);
    put(P_KIND, n.kind);
    put(P_LIVE, n.live ? ON : null);
    put(P_ASIDE, n.aside ? ON : null);
    put(P_REL, n.rel);
    history.replaceState(history.state, "", url);
    window.dispatchEvent(new Event(URL_EVENT));
  };
  return { ...cur, set };
}
