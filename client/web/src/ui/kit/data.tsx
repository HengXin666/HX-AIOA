import { Alert, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Badge } from "@hx/ui/ui/badge";
import { Progress } from "@hx/ui/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hx/ui/ui/table";
import { isInAppHref } from "@hx-aioa/protocol";
import { ChevronRight, ExternalLink, ImageIcon, Maximize2 } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { KitCopy } from "./feedback";
import { KitImageViewer } from "./image-viewer";
import { KIT_ALERT, KIT_BADGE, KIT_BAR, KIT_DOT, KIT_TEXT, type KitTone } from "./tone";

// 数据与提示件 (#214): 数字格, 小事实, 进度, 表格, 图片, 链接, 文字, 提示条
const MUTED = "text-xs text-sem-text-muted";
const PERCENT = 100;
const TEXT_SIZE = { s: "text-xs", m: "text-sm", l: "text-base font-semibold" } as const;
const SEP = " · ";
export const EXTERNAL = { target: "_blank", rel: "noopener noreferrer" } as const;

// copy: 值旁一个复制按钮复制的文字 (插件界面 1.13 kv 格子的 copy)
export type KitCell = { label: string; value: ReactNode; tone?: KitTone; hint?: string; copy?: string };

/** 一格数字: 数字在上, 说明在下, 语义色只点在圆点上 (原总览 Feat)。 */
export function KitStat({ value, label, color }: { value: ReactNode; label: string; color?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-lg font-semibold tabular-nums">{value ?? "-"}</span>
      <span className="flex items-center gap-1.5 text-xs text-sem-text-muted">
        <span aria-hidden className="size-1.5 rounded-full" style={{ background: color ?? "var(--sem-text-muted)" }} />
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

/** 横排小事实 "标签 值"; inline 时用 · 连成一行 (行的次行, 分组汇总); grid 时两列, 标签在上值在下 (资料卡的地址, 系统)。 */
export function KitFacts({ items, inline, grid }: { items: KitCell[]; inline?: boolean; grid?: boolean }) {
  if (grid)
    return (
      <dl data-kit="facts-grid" className="grid min-w-0 grid-cols-2 gap-x-6 gap-y-3">
        {items.map((c, i) => (
          <div key={`${c.label}-${i}`} className="flex min-w-0 flex-col gap-0.5" title={c.hint}>
            <dt className={MUTED}>{c.label}</dt>
            <dd className={`flex min-h-7 min-w-0 items-center gap-1 text-sm tabular-nums ${KIT_TEXT[c.tone ?? "default"]}`}>
              <span className="truncate">{c.value ?? "-"}</span>
              {c.copy && <KitCopy value={c.copy} className="text-sem-text-muted" />}
            </dd>
          </div>
        ))}
      </dl>
    );
  if (inline)
    return (
      <span className="tabular-nums">
        {items.map((c, i) => (
          <Fragment key={`${c.label}-${i}`}>
            {i > 0 && SEP}
            <span className="whitespace-nowrap" title={c.hint}>
              {c.label} <span className={KIT_TEXT[c.tone ?? "default"]}>{c.value ?? "-"}</span>
            </span>
          </Fragment>
        ))}
      </span>
    );
  return (
    <div className={`flex flex-wrap gap-x-4 gap-y-1 tabular-nums ${MUTED}`}>
      {items.map((c, i) => (
        <span key={`${c.label}-${i}`} title={c.hint}>
          {c.label} <span className={KIT_TEXT[c.tone ?? "default"]}>{c.value ?? "-"}</span>
          {c.copy && <KitCopy value={c.copy} className="ml-1 size-5 align-middle text-sem-text-muted" />}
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
        {label && <span className="min-w-0 flex-1 truncate text-sem-text-muted">{label}</span>}
      </div>
      <Progress value={n ? (i / n) * PERCENT : 0} size="sm" tone={KIT_BAR[tone]} />
    </div>
  );
}

// 数字列 (38.6k, ¥1,241, -9%, 12-12 这类) 右对齐等宽, 便于上下比较
const NUMERIC = /^[-+]?[¥$]?\d[\d.,:-]*\s*(%|k|K|万|亿|天|次)?$/;
const isNumericCol = (rows: ReactNode[][], j: number) => rows.length > 0 && rows.every((r) => r[j] === "-" || (typeof r[j] === "string" && NUMERIC.test(r[j] as string)));

export function KitTable({ cols, rows }: { cols: ReactNode[]; rows: ReactNode[][] }) {
  const right = cols.map((_, j) => isNumericCol(rows, j));
  const align = (j: number) => (right[j] ? "text-right tabular-nums" : undefined);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {cols.map((c, i) => (
            <TableHead key={i} className={align(i)}>
              {c}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={i}>
            {r.map((x, j) => (
              <TableCell key={j} className={align(j)}>
                {x}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** 一张图: 按内容宽度显示, 点开 KitImageViewer 看大图 (image.md); onOpen 返回 true 表示宿主已处理; 取不到退回 "图片: 说明" 链接行。 */
export function KitMedia({ url, alt, height, onOpen }: { url: string; alt?: string; height?: number; onOpen?: () => boolean }) {
  const [view, setView] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <a href={url} {...EXTERNAL} className="inline-flex items-center gap-1.5 text-sm text-sem-info hover:underline">
        <ImageIcon className="size-4 text-sem-text-muted" />
        {alt ? `图片: ${alt}` : "查看图片"}
      </a>
    );
  return (
    <>
      <button type="button" aria-label={alt ? `看大图: ${alt}` : "看大图"} onClick={() => onOpen?.() || setView(true)} className="group relative block w-full cursor-zoom-in overflow-hidden rounded-md border border-sem-border">
        <img src={url} alt={alt ?? ""} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="max-h-[40rem] w-full object-contain" style={height ? { height } : undefined} />
        <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-sem-background/85 px-2 py-1 text-xs text-sem-text shadow-sm group-hover:bg-sem-background">
          <Maximize2 className="size-3.5" />
          看大图
        </span>
      </button>
      <KitImageViewer images={[{ src: url, alt: alt ?? "" }]} open={view} onClose={() => setView(false)} />
    </>
  );
}

/** 外部链接; onOpen 返回 true 表示宿主已处理 (不再走默认的新标签页)。 */
/** 链接: http(s) 新标签打开带外链图标; "#/" 开头的站内地址 (#1361) 在本页跳转, 带箭头。 */
export function KitLink({ label, url, onOpen }: { label: ReactNode; url: string; onOpen?: () => boolean }) {
  const inApp = isInAppHref(url);
  return (
    <a href={url} {...(inApp ? {} : EXTERNAL)} onClick={(e) => onOpen?.() && e.preventDefault()} className="inline-flex items-center gap-1 text-sm text-sem-info hover:underline">
      {label}
      {inApp ? <ChevronRight className="size-3.5" /> : <ExternalLink className="size-3.5" />}
    </a>
  );
}

export function KitText({ size = "m", tone = "default", children }: { size?: keyof typeof TEXT_SIZE; tone?: KitTone; children: ReactNode }) {
  return <p className={`break-words ${TEXT_SIZE[size]} ${KIT_TEXT[tone]}`}>{children}</p>;
}

/** 提示条: 出错, 要登录, 额度用完; 右侧可放一个动作; icon 在左 (同安卓 KitNotice 的 icon), 正文用正文色 (同安卓)。 */
export function KitNotice({ tone, title, icon, action, children }: { tone: KitTone; title?: ReactNode; icon?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <Alert variant={KIT_ALERT[tone]}>
      {icon}
      {title && <AlertTitle>{title}</AlertTitle>}
      <AlertDescription className="flex flex-wrap items-center gap-2 break-words text-sem-text">
        <span className="min-w-0 flex-1">{children}</span>
        {action}
      </AlertDescription>
    </Alert>
  );
}
