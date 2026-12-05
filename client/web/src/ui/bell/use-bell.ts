import { PATH_METRICS_LATEST, type MetricLatest } from "@hx-aioa/protocol";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useAttention, useChats, useFeed } from "../../app/hooks";
import { pending } from "../../core/attention";
import { api, currentUser } from "../../core/auth";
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
export function setBellTab(tab: BellTab | null): void {
  const url = new URL(location.href);
  if (tab) url.searchParams.set(BELL_PARAM, tab);
  else url.searchParams.delete(BELL_PARAM);
  history.pushState(history.state, "", url);
  window.dispatchEvent(new Event(URL_EVENT));
}

// 指标只给主人 (metrics/latest 是 OWNER 接口); 弹层打开时取一次
function useMetrics(open: boolean): Record<string, MetricLatest> {
  const [metrics, setMetrics] = useState<Record<string, MetricLatest>>({});
  useEffect(() => {
    if (!open || currentUser()?.role !== "owner") return;
    let live = true;
    api<{ metrics: Record<string, MetricLatest> }>(PATH_METRICS_LATEST).then(
      (r) => live && setMetrics(r.metrics ?? {}),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [open]);
  return metrics;
}

export function useBell(open: boolean): BellModel {
  const snap = useFeed();
  const att = useAttention();
  const list = useChats();
  const nv = useNotifyView();
  const metrics = useMetrics(open);
  return useMemo(() => {
    const items = LAYER_KEYS.flatMap((k) => pending(snap.layers[k]));
    const alerts: ChatAlert[] = list.chats.flatMap((c) => {
      const last = list.last[c.channel];
      const msgs = chats.thread(c.channel)?.items ?? (last ? [last] : []);
      return nv.badge(c, msgs).alerts > 0 ? [{ channel: c.channel, title: titleOf(c), preview: last ? textOf(last) : "", ts: last?.ts ?? 0 }] : [];
    });
    return bellModel({ items, waiting: att.waiting, chats: alerts, metrics, channelOf: groupOf });
  }, [snap, att, list, nv, metrics]);
}
