import { Sparkline } from "@hx/ui/data";
import { Card } from "@hx/ui/ui/card";
import { Input } from "@hx/ui/ui/input";
import { Separator } from "@hx/ui/ui/separator";
import { Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { TONE, type KitTone } from "./tone.gen";

// HX-UI 下一版 (2.32.0, H4) 的 Metric / Timeline / Toolbar 垫片: Web 还锁在 2.29 (design/hx-ui.lock.json), 三个件没发版前先用现有原子件拼;
// 名字与参数照 H4 的 API (@hx/ui/ui/metric, timeline, toolbar), W0 升版后 kit/metric.tsx, timeline.tsx, toolbar.tsx 改成从 HX-UI 引, 删掉本文件。
export type HxTone = "default" | "success" | "warning" | "destructive" | "info" | "muted";
/** Kit 的语义档 (同插件界面 ViewTone) 对到 HX-UI 件的语气。 */
export const HX_TONE: Record<KitTone, HxTone> = { default: "default", muted: "muted", primary: "info", success: "success", warning: "warning", danger: "destructive" };
const DOT: Record<HxTone, string> = { default: TONE.muted, success: TONE.success, warning: TONE.warning, destructive: TONE.danger, info: TONE.info, muted: TONE.muted };
const TEXT: Record<HxTone, string> = { default: "text-sem-text", success: "text-sem-success", warning: "text-sem-warning", destructive: "text-sem-danger", info: "text-sem-info", muted: "text-sem-text-muted" };
const SPARK_W = "w-28";
const SPARK_H = 32;

export type MetricProps = {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  icon?: ReactNode;
  // 变化徽标: 文字自带方向 (↑ 5%), 语气只染这一小段
  delta?: ReactNode;
  deltaTone?: HxTone;
  spark?: number[];
  hint?: ReactNode;
  tone?: HxTone;
  // card: 自己是一张卡片 (页面顶层); plain: 放进区块卡片里, 只铺一层浅底
  variant?: "card" | "plain";
};

/** 指标卡: 名称, 等宽大数值 + 单位, 迷你走势, 变化 + 说明 (H4 Metric)。 */
export function Metric({ label, value, unit, icon, delta, deltaTone = "muted", spark, hint, tone = "default", variant = "card" }: MetricProps) {
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-xs text-sem-text-muted [&>svg]:size-3.5">
        {icon}
        {label}
      </span>
      <span className="flex items-end justify-between gap-3">
        <span className="flex min-w-0 items-baseline gap-1">
          <span className={`text-2xl leading-8 font-semibold tabular-nums ${TEXT[tone]}`}>{value}</span>
          {unit && <span className="text-xs text-sem-text-muted">{unit}</span>}
        </span>
        {spark && spark.length > 1 && (
          <span aria-hidden className={`${SPARK_W} shrink-0`}>
            <Sparkline values={spark} color={tone === "default" || tone === "muted" ? TONE.primary : DOT[tone]} height={SPARK_H} animate={false} />
          </span>
        )}
      </span>
      {(delta || hint) && (
        <span className="flex min-w-0 items-center gap-2 text-xs">
          {delta && <span className={`shrink-0 font-medium tabular-nums ${TEXT[deltaTone]}`}>{delta}</span>}
          {hint && <span className="truncate text-sem-text-muted">{hint}</span>}
        </span>
      )}
    </>
  );
  return variant === "card" ? (
    <Card data-slot="metric" className="h-full min-w-0 gap-2 px-4 py-4">
      {body}
    </Card>
  ) : (
    <div data-slot="metric" className="flex h-full min-w-0 flex-col gap-2 rounded-lg bg-sem-muted/50 px-4 py-3">
      {body}
    </div>
  );
}

export type TimelineItem = { key: string; title: ReactNode; text?: ReactNode; time?: ReactNode; who?: ReactNode; tone?: HxTone; icon?: ReactNode; live?: boolean };

/** 时间线: 竖排节点 + 连线, 每项 标题 / 谁 / 时间 / 正文; 语气只染节点, 节点可换图标 (H4 Timeline)。 */
export function Timeline({ items }: { items: TimelineItem[] }) {
  return (
    <ol data-slot="timeline" className="flex min-w-0 flex-col">
      {items.map((it, i) => (
        <li key={it.key} className="relative grid grid-cols-[20px_1fr_auto] gap-x-3 pb-4 last:pb-0">
          {i < items.length - 1 && <span aria-hidden className="absolute top-6 bottom-0 left-[9.5px] w-px bg-sem-border" />}
          <span aria-hidden className="mt-0.5 grid size-5 place-items-center">
            {it.icon ? (
              <span className={`grid size-5 place-items-center rounded-full bg-sem-muted [&>svg]:size-3 ${TEXT[it.tone ?? "muted"]}`}>{it.icon}</span>
            ) : (
              <span className={`size-2 rounded-full ${it.live ? "animate-pulse motion-reduce:animate-none" : ""}`} style={{ background: DOT[it.tone ?? "muted"] }} />
            )}
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate text-sm font-medium">{it.title}</span>
              {it.who && <span className="shrink-0 text-xs text-sem-text-muted">{it.who}</span>}
              {it.live && <span className="sr-only">进行中</span>}
            </span>
            {it.text && <span className="text-xs text-sem-text-muted">{it.text}</span>}
          </span>
          {it.time && <span className="pt-0.5 text-xs text-sem-text-muted tabular-nums">{it.time}</span>}
        </li>
      ))}
    </ol>
  );
}

/** 工具条: 一行排在内容上方, 搜索 / 分段 / 按钮 (H4 Toolbar, 键盘方向键移动等 2.32.0 再有)。 */
export function Toolbar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="toolbar" aria-label={label} data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-2">
      {children}
    </div>
  );
}

export const ToolbarSpacer = () => <span aria-hidden className="flex-1" />;
export const ToolbarSeparator = () => <Separator orientation="vertical" className="mx-1 h-5" />;

/** 工具条里的搜索框: 回车提交; 不参与方向键。 */
export function ToolbarSearch({ placeholder, value, onSubmit }: { placeholder?: string; value?: string; onSubmit: (q: string) => void }) {
  const [q, setQ] = useState(value ?? "");
  return (
    <span className="relative w-64 min-w-40">
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-sem-text-muted" />
      <Input type="search" value={q} placeholder={placeholder} aria-label={placeholder ?? "搜索"} className="h-8 pl-8 text-sm" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onSubmit(q.trim())} />
    </span>
  );
}
