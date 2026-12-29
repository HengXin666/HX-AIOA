import {
  FIELD_CPU,
  FIELD_DISK,
  FIELD_LOAD,
  FIELD_MEM,
  FIELD_RX,
  FIELD_TEMP,
  FIELD_TX,
  type HostCard,
} from "@hx-aioa/protocol";
import { Sparkline } from "@hx/ui/data";
import { LiveDot } from "@hx/ui/effects/live-dot";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Cpu,
  Gauge,
  HardDrive,
  MemoryStick,
  Thermometer,
} from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { CHART_FROM_ZERO } from "../../core/constants";
import { resources } from "../../core/resources";
import { shortTime } from "../ChatList";
import { KIT_DOT, TONE } from "../kit";
import { NavLink } from "../../app/nav-link";
import { hostFace, usageTone, type HostFace } from "./host-model";
import { AlertChip, ProbeChip } from "./host-parts";

const PCT = 100;
const GIB = 1024 ** 3;
const KIB = 1024;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const TREND = 40;
const BEAT_COLOR: Record<string, string> = {
  g: TONE.success,
  y: TONE.warning,
  r: TONE.danger,
  n: "var(--muted)",
};

/** 字节 -> 1 位小数的 G / M (探针卡统一写法, 如 1.7G) */
export const gb = (bytes: number) =>
  bytes >= GIB
    ? `${(bytes / GIB).toFixed(1)}G`
    : `${(bytes / KIB / KIB).toFixed(1)}M`;
/** KB/s -> 1 位小数的速率 */
export const rate = (kbs?: number) =>
  kbs === undefined
    ? "-"
    : kbs >= KIB
      ? `${(kbs / KIB).toFixed(1)}M/s`
      : `${kbs.toFixed(1)}K/s`;
const uptime = (bootAt?: number) => {
  if (!bootAt) return "";
  const ms = Date.now() - bootAt;
  return ms >= DAY
    ? `${Math.floor(ms / DAY)} 天`
    : `${Math.floor(ms / HOUR)} 小时`;
};
// 条与走势的颜色同主机墙一档: 80 留意, 90 严重 (host-model usageTone)
const level = (pct?: number) => KIT_DOT[usageTone(pct)];

/** 一台主机的最新值: 实时推送优先, 没到时用卡片里的最后快照 */
export function useHostValues(h: HostCard) {
  const buf = resources.buffer(h.subject);
  useSyncExternalStore(
    (fn) => buf.changed.on(fn),
    () => buf.ts.length,
  );
  const last = (f: string) =>
    buf.values(f).filter(Number.isFinite).at(-1) ?? h.last?.values?.[f];
  return {
    buf,
    last,
    cpuTrend: buf.values(FIELD_CPU).filter(Number.isFinite).slice(-TREND),
  };
}

// 探针卡 (#167, 探针墙风格): 头部状态 / 系统 / 运行时长, CPU / 内存 / 磁盘 三条 (写实际用量, 1 位小数), 上下行速率, 负载与温度, CPU 走势, 心跳条
export function ProbeCard({
  h,
  online,
  compact,
  href,
  extra,
}: {
  h: HostCard;
  online: boolean;
  compact?: boolean;
  // 点开主机详情: 整张卡是链接 (中键新标签页, #856); 卡里只有标签, 没有别的可点件
  href?: string;
  extra?: ReactNode;
}) {
  const { last, cpuTrend } = useHostValues(h);
  const info = h.info;
  const cpu = last(FIELD_CPU);
  const mem = last(FIELD_MEM);
  const disk = last(FIELD_DISK);
  const cores = info.cores;
  const memUsed =
    mem !== undefined && info.memTotal
      ? (mem / PCT) * info.memTotal
      : undefined;
  const diskUsed =
    disk !== undefined && info.diskTotal
      ? (disk / PCT) * info.diskTotal
      : undefined;
  const beats = h.beats ?? "";
  // 与行 / 表格同一套状态语言: 头部总有探针版本标, 有告警时左边一道色线, 下面一行告警标 (点某项进详情定位那张走势)
  const face = hostFace(h, online, { cpu, mem, disk, temp: last(FIELD_TEMP) });
  const edge = edgeOf(face);
  const chip = face.state === "offline" || face.alerts.length > 0;
  return (
    <div
      className={`@container relative flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card py-4 pr-4 transition-colors ${href ? "cursor-pointer hover:border-ring/60" : ""} ${edge ? "border-l-[3px] pl-3.5" : "pl-4"}`}
      style={edge ? { borderLeftColor: edge } : undefined}
    >
      <div className="flex items-center gap-2">
        <LiveDot tone={online ? "success" : "muted"} live={online} />
        {href ? (
          <NavLink href={href} className="min-w-0 max-w-[55%] shrink-0 truncate text-sm font-semibold after:absolute after:inset-0 after:rounded-xl">
            {h.subject}
          </NavLink>
        ) : (
          <span className="min-w-0 max-w-[55%] shrink-0 truncate text-sm font-semibold">{h.subject}</span>
        )}
        {info.os && (
          <span className="min-w-0 truncate rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {[info.os, info.arch].filter(Boolean).join(" ")}
          </span>
        )}
        <ProbeChip probe={face.probe} />
        <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
          <Clock className="size-3" />
          {online ? uptime(info.bootAt) || "在线" : `${shortTime(h.seen)} 离线`}
        </span>
      </div>
      {chip && (
        <div className="-mt-1 flex min-w-0">
          <AlertChip subject={h.subject} face={face} seen={h.seen} link={Boolean(href)} />
        </div>
      )}
      <div className="flex flex-col gap-2.5">
        <Bar
          muted={!online}
          icon={<Cpu />}
          label="CPU"
          pct={cpu}
          value={
            cpu === undefined
              ? "-"
              : cores
                ? `${((cpu / PCT) * cores).toFixed(1)} / ${cores} 核`
                : `${cpu.toFixed(1)}%`
          }
        />
        <Bar
          muted={!online}
          icon={<MemoryStick />}
          label="内存"
          pct={mem}
          value={
            memUsed !== undefined
              ? `${gb(memUsed)} / ${gb(info.memTotal!)}`
              : mem === undefined
                ? "-"
                : `${mem.toFixed(1)}%`
          }
        />
        <Bar
          muted={!online}
          icon={<HardDrive />}
          label="磁盘"
          pct={disk}
          value={
            diskUsed !== undefined
              ? `${gb(diskUsed)} / ${gb(info.diskTotal!)}`
              : disk === undefined
                ? "-"
                : `${disk.toFixed(1)}%`
          }
        />
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs @md:grid-cols-4">
        <Stat
          icon={<ArrowDown />}
          color={TONE.teal}
          label="下行"
          value={rate(last(FIELD_RX))}
        />
        <Stat
          icon={<ArrowUp />}
          color={TONE.accent}
          label="上行"
          value={rate(last(FIELD_TX))}
        />
        <Stat
          icon={<Gauge />}
          color={TONE.amber}
          label="负载"
          value={last(FIELD_LOAD)?.toFixed(2) ?? "-"}
        />
        <Stat
          icon={<Thermometer />}
          color={TONE.danger}
          label="温度"
          value={
            last(FIELD_TEMP) === undefined
              ? "-"
              : `${last(FIELD_TEMP)!.toFixed(1)}°C`
          }
        />
      </div>
      {!compact && (
        <div className="h-10">
          {cpuTrend.length >= 2 ? (
            <Sparkline values={cpuTrend} color={level(cpu)} domain={CHART_FROM_ZERO} height={40} />
          ) : (
            <div className="grid h-full place-items-center text-[11px] text-muted-foreground">
              {online ? "等探针推送" : "离线, 没有实时数据"}
            </div>
          )}
        </div>
      )}
      {beats && (
        <div className="flex items-center gap-2">
          <div
            className="flex h-3 flex-1 gap-[2px]"
            aria-label="最近 24 小时心跳"
          >
            {[...beats].map((c, i) => (
              <span
                key={i}
                className="flex-1 rounded-[2px]"
                style={{ background: BEAT_COLOR[c] ?? BEAT_COLOR.n }}
              />
            ))}
          </div>
          {h.avail !== undefined && (
            <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
              {h.avail.toFixed(2)}%
            </span>
          )}
        </div>
      )}
      {extra}
    </div>
  );
}

// 离线时读数是最后快照, 条一律灰 (同表格)
function Bar({
  icon,
  label,
  pct,
  value,
  muted,
}: {
  icon: ReactNode;
  label: string;
  pct?: number;
  value: string;
  muted?: boolean;
}) {
  const c = muted ? TONE.muted : level(pct);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5 text-xs">
        <span className="text-muted-foreground [&>svg]:size-3.5">{icon}</span>
        <span className="text-muted-foreground">{label}</span>
        <span className="ml-auto font-medium tabular-nums">{value}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full transition-[width] duration-500"
          style={{ width: `${Math.min(PCT, pct ?? 0)}%`, background: c }}
        />
      </div>
    </div>
  );
}

function Stat({
  icon,
  color,
  label,
  value,
}: {
  icon: ReactNode;
  color: string;
  label: string;
  value: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 rounded-lg bg-muted/40 px-2 py-1.5">
      <span className="[&>svg]:size-3.5" style={{ color }}>
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-[10px] text-muted-foreground">{label}</span>
        <span className="block truncate font-medium tabular-nums">{value}</span>
      </span>
    </div>
  );
}

/** 左边一道色线: 有红色告警红, 只有黄色告警黄 */
const edgeOf = (face: HostFace): string | undefined =>
  face.alerts.length ? KIT_DOT[face.alerts.some((a) => a.tone === "danger") ? "danger" : "warning"] : undefined;
