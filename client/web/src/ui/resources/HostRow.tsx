import type { HostCard } from "@hx-aioa/protocol";
import { LiveDot } from "@hx/ui/effects/live-dot";
import type { MouseEvent } from "react";
import { NavLink } from "../../app/nav-link";
import { shortTime } from "../ChatList";
import { KIT_DOT, KIT_TEXT } from "../kit";
import { HOST_POINT, hostFace, usageTone, type HostFace, type HostVals } from "./host-model";
import { AlertChip, MiniBar, MiniBeats, pctOf, ProbeChip } from "./host-parts";
import { rate } from "./ProbeCard";

// 方案 A · 行 (哪吒 / NezhaDash 式, 主机墙默认排法): 一台一行约 68px, 宽墙两列; 名字是撑满整行的链接 (点哪儿都进详情),
// 右边一格是当前告警 (点某一项进详情并定位那张走势) 与心跳 (切点 ui.res.hosts.row)
const CELLS = [
  { field: "cpu", label: "CPU" },
  { field: "mem", label: "内存" },
  { field: "disk", label: "磁盘" },
] as const;
// 有色线的行左边线粗 2px, 左内边距少 2px, 各行名字仍对齐
// 名称 | 五格读数 | 告警 + 心跳; 离线与空态的一句话占读数那一格, 各行对齐
const ROW_COLS = "grid-cols-[minmax(10rem,14rem)_minmax(20rem,1fr)_minmax(10rem,13rem)]";
const METRIC_COLS = "grid-cols-[1fr_1fr_1fr_1.3fr_1.3fr]";

/** 左边一道色线: 有红色告警红, 只有黄色告警黄 */
export const edgeOf = (face: HostFace): string | undefined =>
  face.alerts.length ? KIT_DOT[face.alerts.some((a) => a.tone === "danger") ? "danger" : "warning"] : undefined;

export function HostRow({ h, online, v, href, onMenu }: { h: HostCard; online: boolean; v: HostVals; href?: string; onMenu?: (e: MouseEvent) => void }) {
  const face = hostFace(h, online, v);
  const edge = edgeOf(face);
  const sub = [[h.info.os, h.info.arch].filter(Boolean).join(" "), h.info.ip].filter(Boolean).join(" · ");
  return (
    <div
      className={`relative grid h-[68px] min-w-0 items-center gap-4 rounded-xl border border-border bg-card py-0 pr-3.5 transition-colors ${ROW_COLS} ${href ? "cursor-pointer hover:border-ring/60" : ""} ${edge ? "border-l-[3px] pl-3" : "pl-3.5"}`}
      style={edge ? { borderLeftColor: edge } : undefined}
      data-point={HOST_POINT.row}
      onContextMenu={onMenu}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <LiveDot tone={online ? "success" : "muted"} live={online} />
          {href ? (
            <NavLink href={href} className="min-w-0 truncate text-sm font-semibold after:absolute after:inset-0 after:rounded-xl">
              {h.subject}
            </NavLink>
          ) : (
            <span className="min-w-0 truncate text-sm font-semibold">{h.subject}</span>
          )}
          <ProbeChip probe={face.probe} />
        </div>
        <span className="min-w-0 truncate pl-4 text-xs text-muted-foreground">{sub || "-"}</span>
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
          {face.state === "offline" ? offlineLine(h, v) : "在线, 等探针首次推送读数"}
        </span>
      )}
      <div className="flex min-w-0 flex-col items-end gap-1.5">
        <div className="flex h-[22px] min-w-0 max-w-full items-center">
          {face.state === "empty" ? (
            <span className="text-xs text-muted-foreground">-</span>
          ) : face.state === "online" && !face.alerts.length ? (
            <span className={`text-xs ${KIT_TEXT.success}`}>无告警</span>
          ) : (
            <AlertChip subject={h.subject} face={face} seen={h.seen} link={Boolean(href)} />
          )}
        </div>
        <div className="flex w-full items-center gap-2">
          <MiniBeats beats={h.beats} />
          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{h.avail === undefined ? "-" : `${h.avail.toFixed(1)}%`}</span>
        </div>
      </div>
    </div>
  );
}

/** 离线一行: "最后在线 12-28 21:40 · 快照 CPU x% 内存 y% 磁盘 z%" (离线多久在右边的标上) */
export function offlineLine(h: HostCard, v: HostVals): string {
  const snap = CELLS.filter((c) => v[c.field] !== undefined).map((c) => `${c.label} ${pctOf(v[c.field])}`);
  return [`最后在线 ${shortTime(h.seen)}`, snap.length ? `快照 ${snap.join("  ")}` : ""].filter(Boolean).join(" · ");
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
