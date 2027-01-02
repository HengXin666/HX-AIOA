import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Card } from "@hx/ui/ui/card";
import { Switch } from "@hx/ui/ui/switch";
import { useTheme } from "@hx/ui/theme";
import type * as plugins from "../../../core/plugins";
import { MiniWindow } from "../look/MiniWindow";
import { canToggle, isOn } from "./list-model";
import type { OnMenu, Toggle } from "./Market";
import { PluginMedia, stateOf } from "./parts";
import { DARK_ONLY_TEXT, themeCard } from "./theme-market";

// 市场主题分类 (W3, 切点 ui.plugins.list 的主题排法): 主题插件画成迷你窗口卡片, 数据是市场列表里的主题预览 (S1), 不另发请求;
// 点卡片进详情, 右下开关拨开即套用 (usePluginToggle), 右键同列表行的菜单

type GridProps = { items: plugins.PluginItem[]; owner: boolean; selected: string | null; onOpen: (id: string) => void; onMenu?: OnMenu; onToggle: Toggle };

export function ThemeGrid({ items, owner, selected, onOpen, onMenu, onToggle }: GridProps) {
  const mode = useTheme().resolved;
  return (
    <div data-theme-grid="" className="grid grid-cols-2 gap-2">
      {items.map((p) => (
        <ThemeCard key={p.id} p={p} mode={mode} owner={owner} active={p.id === selected} onOpen={() => onOpen(p.id)} onMenu={onMenu?.(p)} onToggle={onToggle} />
      ))}
    </div>
  );
}

type CardProps = { p: plugins.PluginItem; mode: "dark" | "light"; owner: boolean; active: boolean; onOpen: () => void; onMenu?: ReturnType<OnMenu>; onToggle: Toggle };

function ThemeCard({ p, mode, owner, active, onOpen, onMenu, onToggle }: CardProps) {
  const face = themeCard(p.themes, mode);
  const toggle = canToggle(p, owner);
  const on = isOn(p);
  const s = stateOf(p);
  const state = s && !(toggle && (s.text === "已启用" || s.text === "已安装")) ? s.text : null;
  return (
    <Card data-theme-card={p.id} data-active={active || undefined} onContextMenu={onMenu} className={`min-w-0 gap-1.5 p-1.5 ${active ? "border-primary" : ""}`}>
      <Button variant="ghost" aria-label={`查看 ${p.name}`} onClick={onOpen} className="h-auto min-w-0 flex-col items-stretch gap-1.5 p-1 text-left">
        {face ? <MiniWindow seeds={face.seeds} look={face.look} label={`${face.name} 预览`} /> : <PluginMedia id={p.id} icon={p.icon} url={p.iconUrl} size="md" />}
        <span className="block truncate text-sm font-medium">{p.name}</span>
      </Button>
      <div className="flex min-w-0 items-center gap-1 px-1 text-xs text-muted-foreground">
        <span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          {face?.darkOnly && (
            <Badge variant="outline" className="shrink-0 font-normal">
              {DARK_ONLY_TEXT}
            </Badge>
          )}
          {face && face.more > 0 && <span className="shrink-0 tabular-nums">+{face.more} 套</span>}
          {state && <span className="truncate">{state}</span>}
        </span>
        {toggle && <Switch size="sm" aria-label={`${on ? "停用" : "启用"} ${p.name}`} checked={on} onCheckedChange={(v) => onToggle(p, v, p.allowed?.risky ?? [])} />}
      </div>
    </Card>
  );
}
