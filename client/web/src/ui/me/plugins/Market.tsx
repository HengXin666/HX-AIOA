import { CLIENT_KINDS, CLIENT_LABELS, PLUGIN_CATEGORIES } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Card } from "@hx/ui/ui/card";
import { Chip, ChipGroup } from "@hx/ui/ui/chip-group";
import { Input } from "@hx/ui/ui/input";
import { Search } from "lucide-react";
import { useMemo, useState, type MouseEvent } from "react";
import type { PluginItem } from "../../../core/plugins";
import { ADMIN_STATES, EMPTY_FILTER, FEATS, STATES, categoryCounts, facetsOf, filterPlugins, type Feat, type MarketFilter, type MarketState } from "./filter";
import { FitBadge, PluginIcon, facetBits, stateOf } from "./parts";

const MAX_CARD_TAGS = 3;

// 市场首页 (#203, 对照安卓 PluginsPage): 搜索框 + 分类 chip + 平台 / 特性 / 状态 chip, 下面是卡片网格; 开发中的插件排最前
type OnMenu = (p: PluginItem) => (e: MouseEvent) => void;

export function MarketGrid({ items, admin, owner, onOpen, onMenu }: { items: PluginItem[]; admin: boolean; owner: boolean; onOpen: (id: string) => void; onMenu?: OnMenu }) {
  const [f, setF] = useState<MarketFilter>(EMPTY_FILTER);
  const set = (patch: Partial<MarketFilter>) => setF((x) => ({ ...x, ...patch }));
  const shown = useMemo(() => filterPlugins(items, f), [items, f]);
  const counts = useMemo(() => categoryCounts(items, f), [items, f]);
  const states = (Object.keys(STATES) as MarketState[]).filter((s) => admin || !ADMIN_STATES.includes(s));
  const devs = shown.filter((p) => p.dev);
  const rest = shown.filter((p) => !p.dev);
  return (
    <section className="flex flex-col gap-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" placeholder="搜索名字, 简介, 标签" value={f.q} onChange={(e) => set({ q: e.target.value })} />
      </div>
      <ChipGroup aria-label="分类" size="sm" variant="soft" all="全部分类" allCount={filterPlugins(items, { ...f, cat: null }).length} value={f.cat} onValueChange={(v, d) => set({ cat: d.all ? null : v })}>
        {PLUGIN_CATEGORIES.map((c) => (
          <Chip key={c} value={c} count={counts[c]}>
            {c}
          </Chip>
        ))}
      </ChipGroup>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ChipGroup aria-label="平台" type="multiple" size="sm" variant="outline" all="全部平台" value={f.plats} onValueChange={(v) => set({ plats: v })}>
          {CLIENT_KINDS.map((k) => (
            <Chip key={k} value={k}>
              {CLIENT_LABELS[k]}
            </Chip>
          ))}
        </ChipGroup>
        <ChipGroup aria-label="特性" type="multiple" size="sm" variant="outline" value={f.feats} onValueChange={(v) => set({ feats: v as Feat[] })}>
          {(Object.keys(FEATS) as Feat[]).map((k) => (
            <Chip key={k} value={k}>
              {FEATS[k]}
            </Chip>
          ))}
        </ChipGroup>
        <ChipGroup aria-label="状态" size="sm" variant="outline" all="全部状态" value={f.state} onValueChange={(v, d) => set({ state: d.all ? null : (v as MarketState) })}>
          {states.map((s) => (
            <Chip key={s} value={s}>
              {s === "mine" && owner ? "已安装 / 启用" : STATES[s]}
            </Chip>
          ))}
        </ChipGroup>
      </div>
      {!shown.length && (
        <Card className="flex flex-col items-center gap-2 p-6 text-sm text-muted-foreground">
          没有符合条件的插件。
          <Button size="sm" variant="outline" onClick={() => setF(EMPTY_FILTER)}>
            清除筛选
          </Button>
        </Card>
      )}
      {devs.length > 0 && <Grid title="开发中" list={devs} onOpen={onOpen} onMenu={onMenu} />}
      {rest.length > 0 && <Grid title={devs.length ? "市场" : undefined} list={rest} onOpen={onOpen} onMenu={onMenu} />}
    </section>
  );
}

function Grid({ title, list, onOpen, onMenu }: { title?: string; list: PluginItem[]; onOpen: (id: string) => void; onMenu?: OnMenu }) {
  return (
    <div className="flex flex-col gap-2">
      {title && <h3 className="px-1 text-xs font-medium text-muted-foreground">{title}</h3>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((p, i) => (
          <PluginCard key={p.id} p={p} i={i} onOpen={() => onOpen(p.id)} onMenu={onMenu?.(p)} />
        ))}
      </div>
    </div>
  );
}

function PluginCard({ p, i, onOpen, onMenu }: { p: PluginItem; i: number; onOpen: () => void; onMenu?: (e: MouseEvent) => void }) {
  const s = stateOf(p);
  const source = p.sourceName ?? p.allowed?.source;
  const tags = [...(p.category ?? []), ...(p.tags ?? []).map((t) => `#${t}`)].slice(0, MAX_CARD_TAGS + (p.category?.length ?? 0));
  return (
    <button type="button" onClick={onOpen} onContextMenu={onMenu} className="flex h-full flex-col gap-2.5 rounded-xl border border-border bg-card p-3.5 text-left transition-colors hover:border-ring/60 hover:bg-muted/40">
      <span className="flex items-start gap-3">
        <PluginIcon name={p.icon || "puzzle"} url={p.iconUrl} i={i} size="md" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="truncate text-sm font-semibold">{p.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">v{p.installed?.version ?? p.version}</span>
          </span>
          <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{p.summary}</span>
        </span>
      </span>
      {tags.length > 0 && (
        <span className="flex flex-wrap gap-1">
          {tags.map((t, k) => (
            <Badge key={t} variant={k < (p.category?.length ?? 0) ? "secondary" : "outline"} className="text-[11px]">
              {t}
            </Badge>
          ))}
        </span>
      )}
      <span className="mt-auto flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{[...facetBits(facetsOf(p)), source ? `来自 ${source}` : ""].filter(Boolean).join(" · ")}</span>
        {s && (
          <Badge variant="outline" dot={s.dot}>
            {s.text}
          </Badge>
        )}
        <FitBadge fit={p.client} />
      </span>
    </button>
  );
}
