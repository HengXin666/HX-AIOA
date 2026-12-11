import { useMemo, useSyncExternalStore } from "react";
import { useAttention, useChats, useFeed } from "../../app/hooks";
import { pending } from "../../core/attention";
import { bellModel, BELL_PARAM, BELL_TABS, type BellModel, type BellTab, type ChatAlert } from "../../core/bell-model";
import { chats, groupOf, textOf, titleOf } from "../../core/chats";
import { useNotifyView } from "../../core/notify";

const LAYER_KEYS = ["need_me", "happening", "worth_reading"] as const;
const URL_EVENT = "aioa:bell";

// 弹层开着哪一道记在查询串 ?bell=collab|data, 硬刷新, 深链接, 前进后退都能还原
const readTab = (): BellTab | null => {
  const v = new URLSearchParams(location.search).get(BELL_PARAM);
  return (BELL_TABS as readonly string[]).includes(v ?? "") ? (v as BellTab) : null;
};
const onUrl = (fn: () => void) => {
  window.addEventListener("popstate", fn);
  window.addEventListener(URL_EVENT, fn);
  return () => {
    window.removeEventListener("popstate", fn);
    window.removeEventListener(URL_EVENT, fn);
  };
};
export const useBellTab = (): BellTab | null => useSyncExternalStore(onUrl, readTab);
// replace: 从弹层里跳走时就地关, 不留一条 "弹层开着" 的历史, 返回时不重新弹出
export function setBellTab(tab: BellTab | null, replace = false): void {
  const url = new URL(location.href);
  if (tab) url.searchParams.set(BELL_PARAM, tab);
  else url.searchParams.delete(BELL_PARAM);
  if (replace) history.replaceState(history.state, "", url);
  else history.pushState(history.state, "", url);
  window.dispatchEvent(new Event(URL_EVENT));
}

export function useBell(): BellModel {
  const snap = useFeed();
  const att = useAttention();
  const list = useChats();
  const nv = useNotifyView();
  return useMemo(() => {
    const items = LAYER_KEYS.flatMap((k) => pending(snap.layers[k]));
    const alerts: ChatAlert[] = list.chats.flatMap((c) => {
      const last = list.last[c.channel];
      const msgs = chats.thread(c.channel)?.items ?? (last ? [last] : []);
      return nv.badge(c, msgs).alerts > 0 ? [{ channel: c.channel, title: titleOf(c), preview: last ? textOf(last) : "", ts: last?.ts ?? 0 }] : [];
    });
    return bellModel({ items, waiting: att.waiting, chats: alerts, channelOf: groupOf });
  }, [snap, att, list, nv]);
}
