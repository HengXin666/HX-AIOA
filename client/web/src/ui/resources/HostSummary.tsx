import type { HostCard } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Search } from "lucide-react";
import type { ReactNode } from "react";
import { KIT_DOT, KitChips, KitStat, type KitTone } from "../kit";
import { FILTER_LABEL, HOST_FILTERS, HOST_POINT, HOST_SORTS, hostSummary, rateOf, SORT_LABEL, type HostFilter, type HostSort, type HostVals, type WallQuery } from "./host-model";

// 主机墙顶部 (三种排法都有): 上一排总览 (主机, 在线, 离线, 告警, 旧版探针, 在线主机的网络合计; 数字能点, 点了按它筛, 切点 ui.res.hosts.summary),
// 下一排筛选标签 (全部 / 告警 / 离线 / 旧版), 搜索 (名字 / IP / 系统) 与排序 (切点 ui.res.hosts.filter); 筛选排序搜索都记在查询串
const SEARCH = "搜索名字 / IP / 系统";
type Props = {
  list: HostCard[];
  isOnline: (h: HostCard) => boolean;
  valuesOf: (h: HostCard) => HostVals;
  query: WallQuery & { set: (p: Partial<WallQuery>) => void };
  shown: number;
  extra?: ReactNode;
};

export function HostSummary({ list, isOnline, valuesOf, query, shown, extra }: Props) {
  const s = hostSummary(list, isOnline, valuesOf);
  const count: Record<HostFilter, number> = { alert: s.alerts, offline: s.offline, old: s.old };
  const stat = (label: string, value: number, tone: KitTone, filter: HostFilter | null | undefined, hint: string) => {
    const on = filter !== undefined && query.filter === filter && (filter !== null || !query.q);
    const cell = <KitStat value={value} label={label} color={tone === "default" ? undefined : KIT_DOT[tone]} />;
    if (filter === undefined)
      return (
        <div className="px-2 py-1" title={hint}>
          {cell}
        </div>
      );
    return (
      <Button variant="ghost" title={hint} aria-pressed={on} className={`h-auto justify-start px-2 py-1 font-normal ${on ? "bg-muted" : ""}`} onClick={() => query.set(filter === null ? { filter: null, q: "" } : { filter: on ? null : filter })}>
        {cell}
      </Button>
    );
  };
  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-border bg-card" data-point={HOST_POINT.summary}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
        {stat("主机", s.total, "default", null, "全部主机, 点了清掉筛选")}
        {stat("在线", s.online, "success", undefined, "探针连着的主机")}
        {stat("离线", s.offline, "muted", "offline", "探针断开的主机, 点了只看离线")}
        {stat("告警", s.alerts, s.hot ? "danger" : s.alerts ? "warning" : "muted", "alert", "按最新读数: CPU / 内存 / 磁盘 80% 起黄, 90% 起红, 温度 85°C 起; 只算在线主机")}
        {stat("旧版探针", s.old, s.old ? "warning" : "muted", "old", "可更新与不认远程更新的早期探针")}
        <div className="px-2 py-1" title="在线主机的实时速率合计">
          <KitStat value={<span className="whitespace-nowrap">{`↓ ${rateOf(s.rx)}  ↑ ${rateOf(s.tx)}`}</span>} label="网络 (在线合计)" color={KIT_DOT.primary} />
        </div>
        {extra && <div className="ml-auto flex shrink-0 items-center gap-2">{extra}</div>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-3 border-t border-border px-4 py-2.5" data-point={HOST_POINT.filter}>
        <KitChips<HostFilter>
          label="筛选主机"
          all="全部"
          allCount={s.total}
          options={HOST_FILTERS.map((f) => ({ value: f, label: FILTER_LABEL[f], count: count[f] }))}
          value={query.filter}
          onChange={(filter) => query.set({ filter })}
        />
        {(query.filter || query.q) && <span className="text-xs text-muted-foreground tabular-nums">显示 {shown} / {s.total} 台</span>}
        <div className="ml-auto flex items-center gap-2">
          <div className="relative w-64">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query.q} onChange={(e) => query.set({ q: e.target.value })} placeholder={SEARCH} aria-label={SEARCH} className="h-8 pl-8" />
          </div>
          <Select value={query.sort} onValueChange={(v) => query.set({ sort: v as HostSort })}>
            <SelectTrigger size="sm" className="w-36" aria-label="排序">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HOST_SORTS.map((k) => (
                <SelectItem key={k} value={k}>
                  {SORT_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}
