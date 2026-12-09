import { Sparkline } from "@hx/ui/data";
import { Badge } from "@hx/ui/ui/badge";
import type { ReactNode } from "react";
import { Activity, Cloud, FolderGit2, LayoutGrid, PanelsTopLeft, Radio, Server, type LucideIcon } from "lucide-react";
import { href, link } from "../../app/router";
import { NOT_REPORTED, type StripFig, type StripKind, type StripLevel, type StripRow } from "../../core/data-strip-model";
import { ago } from "../chat/agent-status";
import { KIT_TEXT, KitQuiet, TONE, KitLoading } from "../kit";
import { NavIcon } from "../shell/NavIcon";
import { PAGE_SEG } from "../pview/Slot";

// 铃铛数据道 (#426): 每个来源一行小看板 (状态点, 图标, 名字, 重点数字, 走势, 告警数); 有告警或推断的告警时下面多一行说明
const KIND_ICON: Record<StripKind, LucideIcon> = { host: Server, metric: Activity, cf: Cloud, github: FolderGit2, space: LayoutGrid, page: PanelsTopLeft, source: Radio };
const LEVEL_DOT: Record<StripLevel, string> = { danger: TONE.danger, warning: TONE.warning, ok: TONE.success, idle: TONE.muted };
const LEVEL_TEXT: Record<StripLevel, string> = { danger: "严重", warning: "警告", ok: "正常", idle: "没有数据" };
const DERIVED = "推断";
const SPARK_H = 18;
// 走势只看形状: 减去最小值, 否则价格这类大数在小图里是一条平线
const shape = (v: number[]) => {
  const min = Math.min(...v);
  return v.map((x) => x - min);
};

function hrefOf(r: StripRow): string | undefined {
  const [, ...rest] = r.id.split(":");
  const tail = rest.join(":");
  switch (r.kind) {
    case "host":
      return href({ name: "res", tab: "hosts", id: tail });
    case "metric":
      return href({ name: "res", tab: "hosts" });
    case "cf":
      return href({ name: "res", tab: "cf" });
    case "github":
      return href({ name: "res", tab: "gh" });
    case "space":
      return link("plugins", tail);
    case "page":
      return link("plugins", PAGE_SEG, rest.slice(1).join(":"));
    default:
      return r.events[0]?.channel ? link("chat", r.events[0].channel) : link("overview");
  }
}

function sub(r: StripRow): ReactNode {
  if (r.loading) return <KitLoading inline label="正在读取" />;
  if (!r.reported) return r.seen ? `${NOT_REPORTED} · ${ago(r.seen)}看到` : (r.note ?? NOT_REPORTED);
  return r.at ? ago(r.at) : (r.note ?? "");
}

function Fig({ f }: { f: StripFig }) {
  const value = f.value ?? (f.time ? ago(f.time) : "-");
  return (
    <div className="flex w-16 shrink-0 flex-col items-end leading-tight">
      <span className={`max-w-full truncate font-mono text-[13px] font-semibold tabular-nums ${KIT_TEXT[f.tone ?? "default"] || "text-foreground"}`} title={value}>
        {value}
        {f.delta && <span className={`ml-0.5 text-[10px] font-normal ${KIT_TEXT[f.delta.tone ?? "muted"]}`}>{f.delta.text}</span>}
      </span>
      <span className="max-w-full truncate text-[10px] text-muted-foreground" title={f.label}>
        {f.label}
      </span>
    </div>
  );
}

function Line({ r }: { r: StripRow }) {
  const to = hrefOf(r);
  const warnTone = r.level === "danger" ? "danger" : "warning";
  const derived = r.warns.some((w) => w.derived);
  const notes = [...r.alerts.slice(0, 1).map((a) => a.title), ...r.warns.map((w) => w.text)];
  return (
    <a href={to} className="group flex flex-col gap-0.5 rounded-md px-2 py-1.5 hover:bg-muted/60" aria-label={`${r.title}, ${LEVEL_TEXT[r.level]}`}>
      <div className="flex items-center gap-2">
        <span className="size-1.5 shrink-0 rounded-full" style={{ background: LEVEL_DOT[r.level] }} aria-hidden />
        <NavIcon icon={r.icon} fallback={KIND_ICON[r.kind]} className="size-4 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-sm font-medium" title={r.title}>
            {r.title}
          </span>
          <span className="truncate text-[11px] text-muted-foreground">{sub(r)}</span>
        </div>
        {r.figs.map((f, i) => (
          <Fig key={`${f.label}-${i}`} f={f} />
        ))}
        <div className="w-12 shrink-0" aria-hidden>
          {r.spark && r.spark.length > 1 && <Sparkline values={shape(r.spark)} height={SPARK_H} color={LEVEL_DOT[r.level === "idle" ? "ok" : r.level]} animate={false} />}
        </div>
        <div className="flex w-6 shrink-0 justify-end">
          {r.alerts.length > 0 && (
            <Badge variant="outline" dot={r.alerts.some((a) => a.severity === "critical") ? "destructive" : "warning"} title={`${r.alerts.length} 条告警`}>
              {r.alerts.length}
            </Badge>
          )}
        </div>
      </div>
      {notes.length > 0 && (
        <div className="flex min-w-0 items-center gap-1.5 pl-[1.375rem] text-xs">
          {derived && (
            <Badge variant="outline" dot="muted" title="客户端按数据推断, 来源没有上报这条告警">
              {DERIVED}
            </Badge>
          )}
          <span className={`truncate ${KIT_TEXT[warnTone]}`} title={notes.join(" · ")}>
            {notes.join(" · ")}
          </span>
        </div>
      )}
    </a>
  );
}

export function DataStrip({ rows }: { rows: StripRow[] }) {
  if (!rows.length) return <KitQuiet>还没有数据来源</KitQuiet>;
  return (
    <div className="-mx-2 flex flex-col">
      {rows.map((r) => (
        <Line key={r.id} r={r} />
      ))}
    </div>
  );
}
