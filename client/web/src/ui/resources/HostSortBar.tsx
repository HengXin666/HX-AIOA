import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import { ArrowDown, ArrowDownUp, ArrowUp, ChevronDown, ChevronUp, LayoutGrid, Rows3, Search } from "lucide-react";
import { useState } from "react";
import type { HostLook } from "../../core/appearance";
import { KitChips, KitSegment } from "../kit";
import { HOST_POINT, HOST_SORTS, SORT_LABEL, type HostSort, type WallQuery } from "./host-model";

// 排序条 (#34257, 按 dstatus 首页图重写, 切点 ui.res.hosts.filter): 上一排 [排序 <项> ↓] (点了换方向), 搜索 (图里的 分组 / 标签 我们没字段, 换成搜名字 / IP / 系统),
// 右边 实时排序 开关 (关着时只在换排序 / 筛选时排一次, 读数变了卡片不跳), 卡片 / 列表 切换, 收起; 下一排排序项 (只列有数据的)
const SEARCH = "搜索名字 / IP / 系统";
type Props = {
  query: WallQuery & { set: (p: Partial<WallQuery>) => void };
  live: boolean;
  onLive: (on: boolean) => void;
  look: HostLook;
  onLook: (look: HostLook) => void;
  shown: number;
  total: number;
};

export function HostSortBar({ query, live, onLive, look, onLook, shown, total }: Props) {
  const [open, setOpen] = useState(true);
  const asc = query.dir === "asc";
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3" data-point={HOST_POINT.filter}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5 text-sem-info"
          title={query.sort === "default" ? "默认排序没有方向" : asc ? "现在从低到高, 点了换成从高到低" : "现在从高到低, 点了换成从低到高"}
          disabled={query.sort === "default"}
          onClick={() => query.set({ dir: asc ? "desc" : "asc" })}
        >
          <ArrowDownUp />
          排序
          <span className="text-muted-foreground">{SORT_LABEL[query.sort]}</span>
          {query.sort !== "default" && (asc ? <ArrowUp /> : <ArrowDown />)}
        </Button>
        <div className="relative w-60">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query.q} onChange={(e) => query.set({ q: e.target.value })} placeholder={SEARCH} aria-label={SEARCH} className="h-8 pl-8" />
        </div>
        {(query.filter || query.q) && <span className="text-xs text-muted-foreground tabular-nums">显示 {shown} / {total} 台</span>}
        <div className="ml-auto flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-muted-foreground" title="开着时读数一变就重排; 关着时只在换排序或筛选时排一次">
            实时排序
            <Switch size="sm" checked={live} onCheckedChange={onLive} />
          </label>
          <KitSegment<HostLook>
            label="排法"
            value={look}
            onChange={onLook}
            options={[
              { value: "card", label: "", icon: <LayoutGrid aria-label="卡片" /> },
              { value: "list", label: "", icon: <Rows3 aria-label="列表" /> },
            ]}
          />
          <Button size="sm" variant="outline" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? <ChevronUp /> : <ChevronDown />}
            {open ? "收起" : "展开"}
          </Button>
        </div>
      </div>
      {open && (
        <KitChips<HostSort>
          label="排序项"
          look="outline"
          wrap
          options={HOST_SORTS.map((k) => ({ value: k, label: SORT_LABEL[k] }))}
          value={query.sort}
          onChange={(sort) => sort && query.set({ sort, dir: "desc" })}
        />
      )}
    </div>
  );
}
