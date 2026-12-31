import { CLIENT_ANY, CLIENT_ANY_LABEL, CLIENT_LABELS, FALLBACK_ICON, isClientKind, viewSeriesOf, type ClientDecl, type ClientFit, type PluginFacets, type ThemeShown } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Activity, Cloud, GitBranch, HardDrive, Image, KeyRound, Layers, ListChecks, Mail, Monitor, Palette, Puzzle, Tag, Terminal, Tv, type LucideIcon } from "lucide-react";
import { outdated, useAsset, type PluginItem } from "../../../core/plugins";
import { GithubIcon, seriesOf, tint } from "../../kit";
import type { KitBadge as RowBadge } from "../../kit/rows";

// 清单里的 Lucide 图标名 -> 组件; 品牌图标 Lucide 1.x 已移除, GitHub 用 kit 的同形标志 (#846), 没登记的用拼图
const ICONS: Record<string, LucideIcon> = {
  github: GithubIcon,
  "list-checks": ListChecks,
  [FALLBACK_ICON]: Puzzle,
  tag: Tag,
  terminal: Terminal,
  cloud: Cloud,
  key: KeyRound,
  palette: Palette,
  activity: Activity,
  "git-branch": GitBranch,
  "hard-drive": HardDrive,
  image: Image,
  layers: Layers,
  mail: Mail,
  monitor: Monitor,
  tv: Tv,
};

const BOX = {
  sm: "size-9 rounded-lg [&>svg]:size-[18px]",
  md: "size-12 rounded-xl [&>svg]:size-6",
  lg: "size-16 rounded-2xl [&>svg]:size-8",
} as const;

/** 插件图标: 有图标图片 (#203, 服务端代理) 用图片, 拉不到用清单的 lucide 名, 再不行用拼图。 */
export function PluginIcon({ name, url, i = 0, size = "sm" }: { name: string; url?: string; i?: number; size?: keyof typeof BOX }) {
  const src = useAsset(url);
  if (src) return <img src={src} alt="" className={`shrink-0 object-cover ${BOX[size]}`} />;
  const Icon = ICONS[name] ?? Puzzle;
  const tone = seriesOf(i);
  return (
    <span className={`grid shrink-0 place-items-center ${BOX[size]}`} style={{ color: tone, background: tint(tone) }}>
      <Icon />
    </span>
  );
}

/** 主题的一组色: 优先深色 (默认深色, W1), 只有浅色的用浅色 */
export function themeSeeds(t: ThemeShown) {
  return t.seeds.dark ?? t.seeds.light;
}

/** 主题插件的图标: 用它第一个主题的底色画一块, 上面强调色圆点与正文色短条, 一眼看出配色 */
export function ThemeIcon({ theme, size = "sm" }: { theme: ThemeShown; size?: keyof typeof BOX }) {
  const s = themeSeeds(theme);
  if (!s) return <PluginIcon name="palette" size={size} />;
  return (
    <span data-theme-icon={theme.id} className={`relative grid shrink-0 place-items-center overflow-hidden border border-border ${BOX[size]}`} style={{ background: s.canvas }}>
      <span className="absolute inset-y-0 left-0 w-1/3" style={{ background: s.sidebar }} />
      <span className="relative flex flex-col items-start gap-1">
        <span className="size-2 rounded-full" style={{ background: s.accent }} />
        <span className="h-0.5 w-3 rounded-full" style={{ background: s.text }} />
      </span>
    </span>
  );
}

/** 列表与详情页头的图标: 主题插件画色板, 其余用插件图标; 颜色按插件 id 取系列色, 列表与详情同色, 换组不变色 */
export function PluginMedia({ id, icon, url, themes, size = "sm" }: { id: string; icon?: string; url?: string; themes?: ThemeShown[]; size?: keyof typeof BOX }) {
  const t = themes?.[0];
  if (t && !url) return <ThemeIcon theme={t} size={size} />;
  return <PluginIcon name={icon || FALLBACK_ICON} url={url} i={viewSeriesOf(id)} size={size} />;
}

type Dot = "success" | "destructive" | "info" | "muted" | "warning";
/** 一项的状态: 开发中, 可更新, 已安装, 已启用, 待放行 */
export function stateOf(p: PluginItem): { text: string; dot: Dot } | null {
  if (p.foreign) return { text: "别人开发中", dot: "muted" };
  if (p.dev) return { text: "开发中", dot: "info" };
  if (outdated(p)) return { text: `可更新到 v${p.allowed?.version}`, dot: "info" };
  if (p.installed) return { text: "已安装", dot: "success" };
  if (p.enabled) return { text: "已启用", dot: "success" };
  if (!p.allowed) return { text: "待放行", dot: "muted" };
  return null;
}

/** 按端兼容 (#156): Web 不支持, 或要更新到某个构建号 */
export function FitBadge({ fit }: { fit?: ClientFit }) {
  if (!fit || fit.level === "ok") return null;
  if (fit.level === "unsupported")
    return (
      <Badge variant="outline" dot="warning">
        Web 端界面未适配
      </Badge>
    );
  return (
    <Badge variant="outline" dot="warning">
      需 Web 构建 {fit.need} 以上
    </Badge>
  );
}

/** 同 FitBadge, 给列表行 (KitRow badges) 用: 缺能力的标出来 */
export function fitBadge(fit?: ClientFit): RowBadge | null {
  if (!fit || fit.level === "ok") return null;
  return { text: fit.level === "unsupported" ? "Web 端界面未适配" : `需 Web 构建 ${fit.need} 以上`, tone: "warning" };
}

/** 平台分面的显示名: 遍历协议的端表, 新端自动有名字 */
export const platformLabel = (k: ClientDecl): string => (k === CLIENT_ANY ? CLIENT_ANY_LABEL : isClientKind(k) ? CLIENT_LABELS[k] : k);

/** 分面摘要的几小段: 平台, Agent, 服务端, 外部服务 */
export function facetBits(f?: PluginFacets): string[] {
  if (!f) return [];
  return [f.platforms.map(platformLabel).join(" / "), f.agent ? "需要 Agent" : "", f.server ? "带服务端" : "", f.external.length ? `连接 ${f.external.join(", ")}` : ""].filter(Boolean);
}
