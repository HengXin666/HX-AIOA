import type { HostCard } from "@hx-aioa/protocol";
import { LiveDot } from "@hx/ui/effects/live-dot";
import type { MouseEvent } from "react";
import { NavLink } from "../../app/nav-link";
import { shortTime } from "../ChatList";
import { KIT_TEXT } from "../kit";
import { HOST_POINT, hostFace, isHot, usageTone, type AlertField, type HostVals } from "./host-model";
import { MiniBar, MiniBeats, pctOf, ProbeChip } from "./host-parts";
import { rate } from "./ProbeCard";

// 方案 A · 行 (哪吒 / NezhaDash 式, 主机墙默认排法): 一台一行约 64px, 宽墙两列; 整行是去主机详情的链接 (切点 ui.res.hosts.row)
const CELLS: { field: AlertField; label: string }[] = [
  { field: "cpu", label: "CPU" },
  { field: "mem", label: "内存" },
  { field: "disk", label: "磁盘" },
];
// 名称 | 五格读数 | 心跳; 离线与空态的一句话占读数那一格, 各行对齐; 速率字长, 两格宽一些
const ROW_COLS = "grid-cols-[minmax(8rem,13rem)_minmax(19rem,1fr)_7rem]";
const METRIC_COLS = "grid-cols-[1fr_1fr_1fr_1.4fr_1.4fr]";

export function HostRow({ h, online, v, href, onMenu }: { h: HostCard; online: boolean; v: HostVals; href?: string; onMenu?: (e: MouseEvent) => void }) {
  const face = hostFace(h, online, v);
  const hot = isHot(face);
  const os = [h.info.os, h.info.arch].filter(Boolean).join(" ");
  const Shell = href ? NavLink : "div";
  return (
    <div className="contents" data-point={HOST_POINT.row} onContextMenu={onMenu}>
      <Shell
        href={href as string}
        className={`grid h-16 min-w-0 items-center gap-4 rounded-xl border border-border bg-card px-3 transition-colors ${ROW_COLS} ${href ? "cursor-pointer hover:border-ring/60" : ""} ${hot ? "border-l-2 border-l-destructive" : ""} ${online ? "" : "opacity-70"}`}
      >
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <LiveDot tone={online ? "success" : "muted"} live={online} />
            <span className="min-w-0 truncate text-sm font-semibold">{h.subject}</span>
          </div>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {os && <span className="min-w-0 truncate">{os}</span>}
            <ProbeChip probe={face.probe} />
          </div>
        </div>
        {face.state === "online" ? (
          <div className={`grid items-center gap-3 ${METRIC_COLS}`}>
            {CELLS.map((c) => (
              <Metric key={c.field} label={c.label} value={pctOf(v[c.field])} pct={v[c.field]} />
            ))}
            <Metric label="↓ 下行" value={rate(v.rx)} />
            <Metric label="↑ 上行" value={rate(v.tx)} />
          </div>
        ) : (
          <span className="min-w-0 truncate text-xs text-muted-foreground" title={face.state === "offline" ? offlineLine(h, v) : undefined}>
            {face.state === "offline" ? offlineLine(h, v) : "等探针首次推送"}
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-right text-xs text-muted-foreground tabular-nums">{h.avail === undefined ? "-" : `${h.avail.toFixed(2)}%`}</span>
          <MiniBeats beats={h.beats} />
        </div>
      </Shell>
    </div>
  );
}

/** 离线一行: "离线 · 3 小时前的时刻 · 最后快照 CPU x% 内存 y% 磁盘 z%" */
export function offlineLine(h: HostCard, v: HostVals): string {
  const snap = CELLS.filter((c) => v[c.field] !== undefined).map((c) => `${c.label} ${pctOf(v[c.field])}`);
  return [`离线 · ${shortTime(h.seen)}`, snap.length ? `最后快照 ${snap.join(" ")}` : ""].filter(Boolean).join(" · ");
}

// 标签在上, 值在中, 3px 条在下; >= 90 值标红, >= 80 值标黄
function Metric({ label, value, pct }: { label: string; value: string; pct?: number }) {
  const tone = pct === undefined ? "default" : usageTone(pct);
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate text-xs text-muted-foreground">{label}</span>
      <span className={`truncate text-sm font-medium tabular-nums ${tone === "danger" || tone === "warning" ? KIT_TEXT[tone] : ""}`}>{value}</span>
      {pct !== undefined ? <MiniBar pct={pct} /> : <span className="block h-[3px]" />}
    </div>
  );
}
