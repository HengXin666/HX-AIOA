import { CLIENT_KINDS, CLIENT_LABELS, PLUGIN_CATEGORIES } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Switch } from "@hx/ui/ui/switch";
import { ToolbarButton } from "@hx/ui/ui/toolbar";
import { ListFilter, PackageSearch, SearchX } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import type { ThemeShown } from "@hx-aioa/protocol";
import { appearance } from "../../../core/appearance";
import { kitToast } from "../../kit/feedback";
import * as plugins from "../../../core/plugins";
import { errText } from "../parts";
import { ADMIN_STATES, EMPTY_FILTER, FEATS, STATES, categoryCounts, facetsOf, filterPlugins, type Feat, type MarketFilter, type MarketState } from "./filter";
import { MARKET_TABS, canToggle, isOn, tabOf, toggleToast, type ListGroup, type MarketTab } from "./list-model";
import { PluginMedia, facetBits, fitBadge, stateOf } from "./parts";
import { ThemeGrid } from "./ThemeCards";
import { ALL_FILTER_TEXT, THEME_FILTER_TEXT, applyOnEnable, isThemePlugin, undoText } from "./theme-market";
import { KitChips, KitConfirm, KitQuiet, KitRow, KitRowGroup, KitSegment, KitToolbar } from "../../kit";

// 插件页左列表 (切点 ui.plugins.list, W6; 对照 v4 原型 pages/plugins): 页签 已安装 / 发现, 工具条 (搜索 + 筛选), 按状态分组的行;
// 行尾开关 (能拨的才有) 拨完给 "已停用 X · 撤销" 提示; 右键与详情页 ⋯ 同一份菜单 (PluginMenu)
export type OnMenu = (p: plugins.PluginItem) => (e: MouseEvent) => void;
// themes: 主题插件的预览 (市场列表 / 详情带的), 拨开时一键套用 (W3)
type Target = { id: string; name: string; themes?: readonly ThemeShown[] };
export type Toggle = (p: Target, on: boolean, risky: readonly string[]) => void;

/**
 * 拨开关: 开高危的先确认, 拨完提示带撤销 (撤销 = 拨回去, 停用时数据保留所以可逆); 列表与详情页头共用。
 * 这次拨开的是主题插件: 外观选中它的主题 (切点 ui.theme.resolve 的 pick), 提示里的撤销改成换回原来的主题, 插件保持启用 (W3)
 */
export function usePluginToggle({ onChanged, onSet }: { onChanged: () => void; onSet?: (id: string, on: boolean) => void }): { toggle: Toggle; node: ReactNode } {
  const [ask, setAsk] = useState<{ p: Target; risky: readonly string[] } | null>(null);
  const set = (p: Target, on: boolean, undoable = true): Promise<void> =>
    plugins.setEnabled(p.id, on).then(
      () => {
        onSet?.(p.id, on);
        onChanged();
        const t = toggleToast(p.name, on);
        // 撤销停用时的重新启用 (undoable 为 false) 算原本就开着, 不再套用
        const look = applyOnEnable(p, on, !undoable, appearance.get());
        if (look) {
          appearance.set(look.patch);
          kitToast.success(look.text, { undo: () => (appearance.set(look.undo), void kitToast.success(undoText(p.name))) });
        } else if (undoable) kitToast.success(t.text, { undo: () => void set(p, t.undoTo, false) });
        else kitToast.success(t.text);
      },
      (e) => void kitToast.error(errText(e), { retry: () => void set(p, on, undoable) }),
    );
  const toggle: Toggle = (p, on, risky) => (on && risky.length ? setAsk({ p, risky }) : void set(p, on));
  const node = ask && (
    <KitConfirm
      open
      onOpenChange={(o) => !o && setAsk(null)}
      title={`启用 ${ask.p.name}?`}
      description={`它要这些高危权限: ${ask.risky.join(", ")}。确认你信任它。`}
      danger
      action="启用"
      onConfirm={() => set(ask.p, true).then(() => setAsk(null))}
    />
  );
  return { toggle, node };
}

type ListProps = {
  groups: ListGroup[];
  tab: MarketTab;
  counts: Record<MarketTab, number>;
  onTab: (t: MarketTab) => void;
  filter: MarketFilter;
  onFilter: (f: MarketFilter) => void;
  all: plugins.PluginItem[];
  admin: boolean;
  owner: boolean;
  selected: string | null;
  onOpen: (id: string) => void;
  onMenu?: OnMenu;
  onToggle: Toggle;
  sticky: ReadonlySet<string>;
  footer?: ReactNode;
};

/** 左列表: 页签, 工具条, 分组行, 底部设置行 */
export function MarketList(p: ListProps) {
  const { filter: f, onFilter } = p;
  const set = (patch: Partial<MarketFilter>) => onFilter({ ...f, ...patch });
  const tabs = (Object.keys(MARKET_TABS) as MarketTab[]).map((t) => ({ value: t, label: <TabLabel text={MARKET_TABS[t]} n={p.counts[t]} /> }));
  const empty = !p.groups.length;
  const filtered = JSON.stringify(f) !== JSON.stringify(EMPTY_FILTER);
  const themeN = p.all.filter((it) => isThemePlugin(it) && tabOf(it, p.sticky) === p.tab).length;
  return (
    <section data-plugins-list="" className="flex min-w-0 flex-col gap-3">
      <KitSegment label="插件页签" fill options={tabs} value={p.tab} onChange={p.onTab} />
      <KitToolbar label="筛选插件" search={{ placeholder: "搜索名字, 简介, 标签", value: f.q, onChange: (q) => set({ q }), grow: true }} actions={<FilterButton {...p} set={set} />} />
      {(themeN > 0 || f.theme) && <KitChips label="插件种类" all={ALL_FILTER_TEXT} value={f.theme ? "theme" : null} onChange={(v) => set({ theme: v === "theme" })} options={[{ value: "theme", label: THEME_FILTER_TEXT, count: themeN }]} />}
      {empty && <ListEmpty filtered={filtered} tab={p.tab} admin={p.admin} onClear={() => onFilter(EMPTY_FILTER)} onTab={p.onTab} />}
      {f.theme && p.groups.map((g) => (
        <div key={g.key} data-plugins-group={g.key} className="flex flex-col gap-1">
          <h3 className="flex items-baseline gap-1.5 px-1 text-xs text-muted-foreground">
            {g.title}
            <span className="tabular-nums">{g.items.length}</span>
          </h3>
          <ThemeGrid items={g.items} owner={p.owner} selected={p.selected} onOpen={p.onOpen} onMenu={p.onMenu} onToggle={p.onToggle} />
        </div>
      ))}
      {!f.theme && p.groups.map((g) => (
        <div key={g.key} data-plugins-group={g.key} className="flex flex-col gap-1">
          <h3 className="flex items-baseline gap-1.5 px-1 text-xs text-muted-foreground">
            {g.title}
            <span className="tabular-nums">{g.items.length}</span>
          </h3>
          <KitRowGroup inset={false} empty={false}>
            {g.items.map((it) => (
              <Row key={it.id} p={it} owner={p.owner} active={it.id === p.selected} onOpen={() => p.onOpen(it.id)} onMenu={p.onMenu?.(it)} onToggle={p.onToggle} />
            ))}
          </KitRowGroup>
        </div>
      ))}
      {p.footer}
    </section>
  );
}

/** 列表空了: 筛掉了 (清除筛选), 还没装 (去发现), 发现里没别的了 */
function ListEmpty({ filtered, tab, admin, onClear, onTab }: { filtered: boolean; tab: MarketTab; admin: boolean; onClear: () => void; onTab: (t: MarketTab) => void }) {
  if (filtered)
    return (
      <MarketEmpty
        icon={<SearchX />}
        title="没有符合条件的插件"
        hint="换个关键词, 或放宽筛选。"
        action={
          <Button size="sm" variant="outline" onClick={onClear}>
            清除筛选
          </Button>
        }
      />
    );
  if (tab === "installed")
    return (
      <MarketEmpty
        icon={<PackageSearch />}
        title="还没有装插件"
        hint="去 发现 里挑一个启用或安装。"
        action={
          <Button size="sm" variant="outline" onClick={() => onTab("discover")}>
            去发现
          </Button>
        }
      />
    );
  return <MarketEmpty icon={<PackageSearch />} title="市场里没有别的插件了" hint={admin ? "在下面的 市场源与导入 里加仓库或导入插件。" : "管理员加了市场源后, 新插件会出现在这里。"} />;
}

function TabLabel({ text, n }: { text: string; n: number }) {
  return (
    <span className="flex items-baseline gap-1.5">
      {text}
      <span className="text-xs tabular-nums opacity-70">{n}</span>
    </span>
  );
}

/** 一行: 图标 (主题插件是色板), 名字, 分面一行, 状态与缺能力标签, 行尾开关 */
function Row({ p, owner, active, onOpen, onMenu, onToggle }: { p: plugins.PluginItem; owner: boolean; active: boolean; onOpen: () => void; onMenu?: (e: MouseEvent) => void; onToggle: Toggle }) {
  const s = stateOf(p);
  const toggle = canToggle(p, owner);
  const on = isOn(p);
  const source = p.sourceName ?? p.allowed?.source;
  const sub = [...facetBits(facetsOf(p)), source ? `来自 ${source}` : ""].filter(Boolean).join(" · ") || p.summary;
  const fit = fitBadge(p.client);
  // 开关行的 已启用 / 已安装 由开关本身表达, 不再重复标签
  const state = s && !(toggle && (s.text === "已启用" || s.text === "已安装")) ? s : null;
  const badges = [...(state ? [{ text: state.text, tone: state.dot === "info" ? ("primary" as const) : state.dot === "success" ? ("success" as const) : ("muted" as const) }] : []), ...(fit ? [fit] : [])];
  return (
    <KitRow
      size="sm"
      title={p.name}
      sub={sub}
      lines={1}
      media={<PluginMedia id={p.id} icon={p.icon} url={p.iconUrl} themes={p.themes} />}
      badges={badges.length ? badges : undefined}
      active={active}
      arrow={false}
      onOpen={onOpen}
      onMenu={onMenu}
      attrs={{ "data-plugin-row": p.id }}
      actions={toggle ? <Switch aria-label={`${on ? "停用" : "启用"} ${p.name}`} checked={on} onCheckedChange={(v) => onToggle(p, v, p.allowed?.risky ?? [])} /> : undefined}
    />
  );
}

/** 筛选: 分类, 平台, 特性, 状态 (#203 原样搬进弹层); 有条件时按钮上带个数 */
function FilterButton({ filter: f, all, admin, owner, set }: ListProps & { set: (patch: Partial<MarketFilter>) => void }) {
  const counts = categoryCounts(all, f);
  const states = (Object.keys(STATES) as MarketState[]).filter((s) => admin || !ADMIN_STATES.includes(s));
  const n = (f.cat ? 1 : 0) + f.plats.length + f.feats.length + (f.state ? 1 : 0);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <ToolbarButton aria-label="筛选" data-plugins-filter="">
          <ListFilter />
          {n > 0 && <span className="tabular-nums">{n}</span>}
        </ToolbarButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-[min(22rem,calc(100vw-2rem))] gap-3">
        <KitChips label="分类" wrap all="全部分类" allCount={filterPlugins(all, { ...f, cat: null }).length} value={f.cat} onChange={(cat) => set({ cat })} options={PLUGIN_CATEGORIES.map((c) => ({ value: c, label: c, count: counts[c] }))} />
        <KitChips label="平台" wrap multiple value={f.plats} onChange={(plats) => set({ plats })} options={CLIENT_KINDS.map((k) => ({ value: k, label: CLIENT_LABELS[k] }))} />
        <KitChips label="特性" wrap multiple value={f.feats} onChange={(feats) => set({ feats })} options={(Object.keys(FEATS) as Feat[]).map((k) => ({ value: k, label: FEATS[k] }))} />
        <KitChips label="状态" wrap all="全部状态" value={f.state} onChange={(state) => set({ state })} options={states.map((s) => ({ value: s, label: s === "mine" && owner ? "已安装 / 启用" : STATES[s] }))} />
        {n > 0 && (
          <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => set({ ...EMPTY_FILTER, q: f.q, theme: f.theme })}>
            清除筛选
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** 列表的空态 (#925, 对照 hxoa 面板 EmptyState): 虚线框里放 KitQuiet, 圆底图标 + 标题 + 说明 (+ 一个动作) */
export function MarketEmpty({ icon, title, hint, action }: { icon: ReactNode; title: string; hint: ReactNode; action?: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border border-dashed border-border">
      <KitQuiet size="page" icon={icon} hint={hint} action={action}>
        {title}
      </KitQuiet>
    </div>
  );
}
