import { PATH_CF_USAGE, PATH_GITHUB_DAILY, PATH_METRICS_LATEST, pluginViewPath, QUERY_SLOT, type CfUsage, type GithubDailyResult, type MetricLatest, type PluginView, type SpaceData } from "@hx-aioa/protocol";
import { useEffect, useMemo, useState } from "react";
import { useResources, useUser } from "../../app/hooks";
import { api, ApiError } from "../../core/auth";
import type { DataItem } from "../../core/bell-model";
import { stripRows } from "../../core/data-strip";
import type { Fetched, StripRow } from "../../core/data-strip-model";
import { spaceData, useSpaces } from "../../core/spaces";
import { useMounts } from "../../core/slots";

// 铃铛数据道 (#426): 弹层打开时把每个来源已有的接口各取一次, 不新增服务端接口; 指标与 CF 只给主人
const PAGE_SLOT = "app.page";
const GITHUB_DAYS = 14;
const tzMin = () => -new Date().getTimezoneOffset();
const errOf = (e: unknown): Fetched<never> => ({ error: e instanceof Error ? e.message : String(e), status: e instanceof ApiError ? e.status : 0 });

/** 一批按 key 取的接口: 打开时每个 key 取一次, 关上再打开重取。 */
function useFetchAll<T>(open: boolean, keys: string[], fetch: (key: string) => Promise<T>): Record<string, Fetched<T>> {
  const [got, setGot] = useState<Record<string, Fetched<T>>>({});
  const sig = keys.join("\n");
  useEffect(() => {
    if (!open) return;
    let live = true;
    const ks = sig ? sig.split("\n") : [];
    setGot(Object.fromEntries(ks.map((k) => [k, { busy: true }])));
    for (const k of ks)
      fetch(k).then(
        (data) => live && setGot((g) => ({ ...g, [k]: { data } })),
        (e: unknown) => live && setGot((g) => ({ ...g, [k]: errOf(e) })),
      );
    return () => {
      live = false;
    };
    // fetch 每次渲染都是新的, 只按 key 与开合重取
  }, [open, sig]);
  return got;
}

const CF = "cf";
const GH = "gh";
const METRICS = "metrics";

export function useDataStrip(open: boolean, events: DataItem[]): StripRow[] {
  const owner = useUser()?.role === "owner";
  const { hosts } = useResources();
  const { list } = useSpaces();
  const mounts = useMounts(PAGE_SLOT);
  const spaces = useMemo(() => list.filter((s) => !s.state?.hidden), [list]);
  const fixed = useFetchAll<unknown>(open, owner ? [CF, GH, METRICS] : [GH], (k) =>
    k === CF ? api<CfUsage>(PATH_CF_USAGE) : k === GH ? api<GithubDailyResult>(`${PATH_GITHUB_DAILY}?days=${GITHUB_DAYS}&tz=${tzMin()}`) : api<{ metrics: Record<string, MetricLatest> }>(PATH_METRICS_LATEST),
  );
  const sdata = useFetchAll<SpaceData>(
    open,
    spaces.map((s) => s.id),
    (id) => spaceData(id),
  );
  const pageKeys = mounts.map((m) => `${m.plugin}\t${m.view}`);
  const views = useFetchAll<PluginView>(open, pageKeys, (k) => {
    const [plugin, view] = k.split("\t") as [string, string];
    return api<PluginView>(`${pluginViewPath(plugin, view)}?${QUERY_SLOT}=${PAGE_SLOT}`);
  });
  return useMemo(() => {
    const busy = { busy: true };
    const metrics = (fixed[METRICS]?.data as { metrics?: Record<string, MetricLatest> } | undefined)?.metrics ?? {};
    return stripRows({
      hosts,
      metrics,
      cf: owner ? ((fixed[CF] ?? busy) as Fetched<CfUsage>) : null,
      github: (fixed[GH] ?? busy) as Fetched<GithubDailyResult>,
      spaces: spaces.map((space) => ({ space, data: sdata[space.id] ?? busy })),
      pages: mounts.map((m) => ({ mount: { id: m.id, plugin: m.plugin, view: m.view, title: m.title, icon: m.icon }, view: views[`${m.plugin}\t${m.view}`] ?? busy })),
      events,
    });
  }, [hosts, owner, fixed, spaces, sdata, mounts, views, events]);
}
