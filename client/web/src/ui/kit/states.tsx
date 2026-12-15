import { Button } from "@hx/ui/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { RefreshCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

// 三态 (#537 加载不留白, docs/design/ui-spec/patterns/states.md): 空 KitQuiet, 加载 KitLoading, 出错 KitError; 与安卓 States.kt 同名同参
const LOADING_ROWS = 3;
const ROW_FADE = 0.18;
const ROW_WIDTHS = [70, 55, 40] as const;
// 胶囊骨架的宽 (px), 与一排两到四字的标签相近
const CHIP_WIDTHS = [52, 68, 60, 76] as const;
const RETRY = "重试";

type Size = "compact" | "page";

/** 没内容: 图标 + 一句话 (+ 次行说明, + 一个动作), 依次浮上来, 占住高度。 */
export function KitQuiet({ icon, children, hint, action, tone = "muted", size = "compact" }: { icon?: ReactNode; children: ReactNode; hint?: ReactNode; action?: ReactNode; tone?: "success" | "muted"; size?: Size }) {
  return (
    <Empty size={size} variant="muted" animate="rise" className="flex-1 py-8">
      <EmptyMedia variant="icon" tone={tone}>
        {icon}
      </EmptyMedia>
      <EmptyTitle as="p" className={size === "page" ? "font-semibold" : "text-sm font-normal text-sem-text-muted"}>
        {children}
      </EmptyTitle>
      {hint && <EmptyDescription>{hint}</EmptyDescription>}
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

/**
 * 加载: 与列表行同形的骨架, 依次变淡, 不留白也不跳版; divided 时行间画线 (列表里用)。
 * height: 与内容同形的一整块 (图表, 热力格, 编辑器), 占住内容的高度; inline: 行内一小段, 替一个还没到的值 (计数, 状态, 额度);
 * chips: 一排胶囊, 替还没到的一排标签 (KitChips)。
 */
export function KitLoading({ rows = LOADING_ROWS, divided = false, label = "正在读取", height, inline = false, chips }: { rows?: number; divided?: boolean; label?: string; height?: number; inline?: boolean; chips?: number }) {
  if (chips)
    return (
      <div role="status" aria-busy="true" aria-label={label} className="flex flex-wrap gap-2">
        {Array.from({ length: chips }, (_, i) => (
          <Skeleton key={i} className="h-7 rounded-full" style={{ width: CHIP_WIDTHS[i % CHIP_WIDTHS.length] }} />
        ))}
      </div>
    );
  if (inline) return <span role="status" aria-busy="true" aria-label={label} className="inline-block h-3 w-16 animate-pulse rounded-md bg-sem-muted align-middle motion-reduce:animate-none" />;
  if (height)
    return (
      <div role="status" aria-busy="true" aria-label={label} className="w-full">
        <Skeleton className="w-full rounded-lg" style={{ height }} />
      </div>
    );
  return (
    <ul aria-busy="true" aria-label={label} className="flex w-full flex-col">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className={`flex items-start gap-2.5 px-3 py-2.5 ${divided ? "border-b border-sem-border" : ""}`} style={{ opacity: 1 - i * ROW_FADE }}>
          <Skeleton className="mt-0.5 size-4 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-4" style={{ width: `${ROW_WIDTHS[i % ROW_WIDTHS.length]}%` }} />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** 出错: 红色图标 + 标题 + 原因原样 (+ 提示), 给了 onRetry 就有 "重试"。 */
export function KitError({ title = "读取失败", reason, onRetry, children, size = "compact" }: { title?: ReactNode; reason?: string; onRetry?: () => void; children?: ReactNode; size?: Size }) {
  return (
    <Empty size={size} variant="muted" animate="rise" className="flex-1 py-8">
      <EmptyMedia variant="icon" tone="destructive">
        <TriangleAlert />
      </EmptyMedia>
      <EmptyTitle as="p" className="text-sm">
        {title}
      </EmptyTitle>
      {(reason || children) && (
        <EmptyDescription>
          {reason && <span className="block break-all font-mono text-xs">{reason}</span>}
          {children && <span className="mt-1 block">{children}</span>}
        </EmptyDescription>
      )}
      {onRetry && (
        <EmptyContent>
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RefreshCw />
            {RETRY}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}
