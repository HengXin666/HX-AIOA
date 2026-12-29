import { useSyncExternalStore } from "react";
import { HOST_FILTERS, HOST_SORTS, type HostFilter, type HostSort, type WallQuery } from "./host-model";

// 主机墙的筛选 / 排序 / 搜索记在查询串 (同信息流 feed-filter, 切点 ui.res.hosts.filter): ?hf=alert|offline|old &hs=<排序项> &hd=asc (默认从高到低) &hq=<搜索>;
// 刷新与发链接都能还原, 三种排法同一份; 改了不进历史
const P_FILTER = "hf";
const P_SORT = "hs";
const P_QUERY = "hq";
const P_DIR = "hd";
const URL_EVENT = "aioa:host-filter";

const read = (): string => {
  const q = new URLSearchParams(location.search);
  return [q.get(P_FILTER) ?? "", q.get(P_SORT) ?? "", q.get(P_QUERY) ?? "", q.get(P_DIR) ?? ""].join("\n");
};
const onUrl = (fn: () => void) => {
  window.addEventListener("popstate", fn);
  window.addEventListener(URL_EVENT, fn);
  return () => {
    window.removeEventListener("popstate", fn);
    window.removeEventListener(URL_EVENT, fn);
  };
};

export function useHostFilter(): WallQuery & { set: (p: Partial<WallQuery>) => void } {
  const [f = "", s = "", q = "", d = ""] = useSyncExternalStore(onUrl, read).split("\n");
  const cur: WallQuery = {
    filter: (HOST_FILTERS as readonly string[]).includes(f) ? (f as HostFilter) : null,
    sort: (HOST_SORTS as readonly string[]).includes(s) ? (s as HostSort) : "default",
    dir: d === "asc" ? "asc" : "desc",
    q,
  };
  const set = (next: Partial<WallQuery>): void => {
    const n = { ...cur, ...next };
    const url = new URL(location.href);
    const put = (name: string, v: string | null) => (v ? url.searchParams.set(name, v) : url.searchParams.delete(name));
    put(P_FILTER, n.filter);
    put(P_SORT, n.sort === "default" ? null : n.sort);
    put(P_QUERY, n.q);
    put(P_DIR, n.dir === "asc" ? "asc" : null);
    history.replaceState(history.state, "", url);
    window.dispatchEvent(new Event(URL_EVENT));
  };
  return { ...cur, set };
}
