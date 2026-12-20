import { CLIENT_ANY, CLIENT_ANY_LABEL, CLIENT_LABELS, FALLBACK_ICON, isClientKind, type ClientDecl, type ClientFit, type PluginFacets } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Cloud, KeyRound, ListChecks, Puzzle, Tag, Terminal, type LucideIcon } from "lucide-react";
import { outdated, useAsset, type PluginItem } from "../../../core/plugins";
import { GithubIcon, seriesOf, tint } from "../../kit";

// 清单里的 Lucide 图标名 -> 组件; 品牌图标 Lucide 1.x 已移除, GitHub 用 kit 的同形标志 (#846), 没登记的用拼图
const ICONS: Record<string, LucideIcon> = {
  github: GithubIcon,
  "list-checks": ListChecks,
  [FALLBACK_ICON]: Puzzle,
  tag: Tag,
  terminal: Terminal,
  cloud: Cloud,
  key: KeyRound,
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

/** 平台分面的显示名: 遍历协议的端表, 新端自动有名字 */
export const platformLabel = (k: ClientDecl): string => (k === CLIENT_ANY ? CLIENT_ANY_LABEL : isClientKind(k) ? CLIENT_LABELS[k] : k);

/** 分面摘要的几小段: 平台, Agent, 服务端, 外部服务 */
export function facetBits(f?: PluginFacets): string[] {
  if (!f) return [];
  return [f.platforms.map(platformLabel).join(" / "), f.agent ? "需要 Agent" : "", f.server ? "带服务端" : "", f.external.length ? `连接 ${f.external.join(", ")}` : ""].filter(Boolean);
}
