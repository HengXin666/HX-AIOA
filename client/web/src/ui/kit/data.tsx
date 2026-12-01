import { Alert, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Badge } from "@hx/ui/ui/badge";
import { Empty, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { Progress } from "@hx/ui/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hx/ui/ui/table";
import { ExternalLink } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { KIT_ALERT, KIT_BADGE, KIT_BAR, KIT_DOT, KIT_TEXT, type KitTone } from "./tone";

// 数据与提示件 (#214): 数字格, 小事实, 进度, 表格, 图片, 链接, 文字, 空态, 提示条
const MUTED = "text-xs text-muted-foreground";
const PERCENT = 100;
const TEXT_SIZE = { s: "text-xs", m: "text-sm", l: "text-base font-semibold" } as const;
const SEP = " · ";
const EXTERNAL = { target: "_blank", rel: "noopener noreferrer" } as const;

export type KitCell = { label: string; value: ReactNode; tone?: KitTone; hint?: string };

/** 一格数字: 数字在上, 说明在下, 语义色只点在圆点上 (原总览 Feat)。 */
export function KitStat({ value, label, color }: { value: ReactNode; label: string; color?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-lg font-semibold tabular-nums">{value ?? "-"}</span>
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span aria-hidden className="size-1.5 rounded-full" style={{ background: color ?? "var(--muted-foreground)" }} />
        {label}
      </span>
    </div>
  );
}

/** 一排数字格。 */
export function KitStats({ items }: { items: KitCell[] }) {
  return (
    <div className="flex flex-wrap gap-x-8 gap-y-3">
      {items.map((c, i) => (
        <div key={`${c.label}-${i}`} title={c.hint}>
          <KitStat value={c.value} label={c.label} color={c.tone && c.tone !== "default" ? KIT_DOT[c.tone] : undefined} />
        </div>
      ))}
    </div>
  );
}

/** 横排小事实 "标签 值"; inline 时用 · 连成一行 (行的次行, 分组汇总)。 */
export function KitFacts({ items, inline }: { items: KitCell[]; inline?: boolean }) {
  if (inline)
    return (
      <span className="tabular-nums">
        {items.map((c, i) => (
          <Fragment key={`${c.label}-${i}`}>
            {i > 0 && SEP}
            {c.label} <span className={KIT_TEXT[c.tone ?? "default"]}>{c.value ?? "-"}</span>
          </Fragment>
        ))}
      </span>
    );
  return (
    <div className={`flex flex-wrap gap-x-4 gap-y-1 tabular-nums ${MUTED}`}>
      {items.map((c, i) => (
        <span key={`${c.label}-${i}`} title={c.hint}>
          {c.label} <span className={KIT_TEXT[c.tone ?? "default"]}>{c.value ?? "-"}</span>
        </span>
      ))}
    </div>
  );
}

/** 第 i / n 项。 */
export function KitSteps({ i, n, label, tone = "primary", live }: { i: number; n: number; label?: ReactNode; tone?: KitTone; live?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2 text-sm tabular-nums">
        <Badge variant="outline" dot={KIT_BADGE[tone]} live={live}>
          第 {i} / {n} 项
        </Badge>
        {label && <span className="min-w-0 flex-1 truncate text-muted-foreground">{label}</span>}
      </div>
      <Progress value={n ? (i / n) * PERCENT : 0} size="sm" tone={KIT_BAR[tone]} />
    </div>
  );
}

export function KitTable({ cols, rows }: { cols: ReactNode[]; rows: ReactNode[][] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {cols.map((c, i) => (
            <TableHead key={i}>{c}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={i}>
            {r.map((x, j) => (
              <TableCell key={j}>{x}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function KitMedia({ url, alt, height }: { url: string; alt?: string; height?: number }) {
  return <img src={url} alt={alt ?? ""} loading="lazy" referrerPolicy="no-referrer" className="max-h-64 max-w-full rounded-md object-contain" style={height ? { height } : undefined} />;
}

export function KitLink({ label, url }: { label: ReactNode; url: string }) {
  return (
    <a href={url} {...EXTERNAL} className="inline-flex items-center gap-1 text-sm text-info hover:underline">
      {label}
      <ExternalLink className="size-3.5" />
    </a>
  );
}

export function KitText({ size = "m", tone = "default", children }: { size?: keyof typeof TEXT_SIZE; tone?: KitTone; children: ReactNode }) {
  return <p className={`break-words ${TEXT_SIZE[size]} ${KIT_TEXT[tone]}`}>{children}</p>;
}

/** 卡片里没内容: 图标 + 一句话, 依次浮上来, 占住高度 (原总览 Quiet)。 */
export function KitQuiet({ icon, children, tone = "muted" }: { icon?: ReactNode; children: ReactNode; tone?: "success" | "muted" }) {
  return (
    <Empty size="compact" variant="muted" animate="rise" className="flex-1 py-8">
      <EmptyMedia variant="icon" tone={tone}>
        {icon}
      </EmptyMedia>
      <EmptyTitle as="p" className="text-sm font-normal text-muted-foreground">
        {children}
      </EmptyTitle>
    </Empty>
  );
}

/** 提示条: 出错, 要登录, 额度用完; 右侧可放一个动作。 */
export function KitNotice({ tone, title, action, children }: { tone: KitTone; title?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <Alert variant={KIT_ALERT[tone]}>
      {title && <AlertTitle>{title}</AlertTitle>}
      <AlertDescription className="flex flex-wrap items-center gap-2 break-words">
        <span className="min-w-0 flex-1">{children}</span>
        {action}
      </AlertDescription>
    </Alert>
  );
}
