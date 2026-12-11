import type { MouseEvent } from "react";
import { useKitMenu } from "../kit/KitMenu";
import { hostMenu } from "../resources/hostMenu";
import { useHostActions } from "../resources/hostActions";
import {
  FIELD_CPU,
  FIELD_DISK,
  FIELD_LOAD,
  FIELD_MEM,
  FIELD_RX,
  FIELD_TEMP,
  FIELD_TX,
  PATH_CF_USAGE,
  type HostCard,
} from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { ChevronRight, Cloud, HeartPulse } from "lucide-react";
import { useResources } from "../../app/hooks";
import { href } from "../../app/router";
import { api } from "../../core/auth";
import { shortTime } from "../ChatList";
import { useOnce } from "../resources/useOnce";
import { GHeartbeat, GQuota } from "./glyphs";
import { KitBlock, KitQuiet, TONE, KitLoading } from "../kit";

// "服务器" 看板 (#167, 对照安卓 Boards.ServerBoard): 只放一眼能看的摘要, 细节在资源页 (主机 / CF 额度), 两边不重复。
// 每台设备一张小卡: 在线, CPU 温度, CPU / 内存 / 磁盘, 最近一段心跳; CF 只列今天最紧的几项
type Quota = { key: string; label: string; used: number; limit: number };
type CfUsage = { configured: boolean; at?: number; items?: Quota[] };

const BEAT = {
  g: TONE.success,
  y: TONE.warning,
  r: TONE.danger,
  n: "var(--muted)",
} as Record<string, string>;
const BEATS_SHOWN = 24;
const QUOTAS_SHOWN = 3;
const PCT = 100;
const TEMP_WARN = 80;
const TEMP_HOT = 90;
const LOAD_WARN = 80;
const LOAD_HOT = 90;
const heat = (v: number, warn: number, hot: number) =>
  v >= hot ? TONE.danger : v >= warn ? TONE.warning : undefined;

export function ServerBoard() {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <Devices className="lg:col-span-8" />
      <CfToday className="lg:col-span-4" />
    </div>
  );
}

/** hint 为假时不出说明行 (铃铛弹层里, #582)。 */
export function Devices({ className, hint = true }: { className?: string; hint?: boolean }) {
  const { probes, hosts } = useResources();
  const on = new Set(probes);
  const menu = useKitMenu();
  const actions = useHostActions();
  return (
    <KitBlock
      title="设备"
      icon={<GHeartbeat />}
      count={hosts.length}
      hint={hint ? "温度是 CPU 温度, 心跳条是最近一段: 绿正常, 黄延迟大, 红失联" : undefined}
      className={className}
      action={<More to={href({ name: "res", tab: "hosts" })} label="主机" />}
    >
      {!hosts.length && <KitQuiet icon={<HeartPulse />}>还没有探针</KitQuiet>}
      <div className="@container">
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(250px,1fr))]">
          {hosts.map((h) => (
            <Device
              key={h.subject}
              h={h}
              online={on.has(h.subject) || h.online}
              onContextMenu={menu.open(() => [...hostMenu(h), ...actions.items(h, on.has(h.subject) || h.online)])}
            />
          ))}
        </div>
      </div>
      {menu.node}
      {actions.node}
    </KitBlock>
  );
}

const KB = 1024;
const GB = KB ** 3;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
// 网速: KB/s 进 MB/s
const rate = (kb?: number) => (kb === undefined ? "-" : kb >= KB ? `${(kb / KB).toFixed(1)}M` : `${Math.round(kb)}K`);
const size = (bytes?: number) => (bytes ? `${Math.round(bytes / GB)}G` : "");
function uptime(bootAt: number | undefined, now: number): string {
  if (!bootAt) return "";
  const d = now - bootAt;
  return d >= DAY_MS ? `${Math.floor(d / DAY_MS)} 天` : `${Math.max(1, Math.floor(d / HOUR_MS))} 小时`;
}

/** 一条指标: 名字, 细进度条 (按负载变色), 数值; 像探针面板那样一行一项。 */
function Meter({ label, value, sub }: { label: string; value?: number; sub?: string }) {
  const color = value === undefined ? undefined : (heat(value, LOAD_WARN, LOAD_HOT) ?? TONE.success);
  return (
    <div className="grid grid-cols-[2.6rem_1fr_2.8rem] items-center gap-2 text-[11px]">
      <span className="truncate text-muted-foreground" title={sub ? `${label} · ${sub}` : label}>
        {label}
      </span>
      <span className="h-1.5 overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.min(PCT, value ?? 0)}%`, background: color }} />
      </span>
      <span className="text-right font-mono tabular-nums" style={{ color: color === TONE.success ? undefined : color }}>
        {value === undefined ? "-" : `${Math.round(value)}%`}
      </span>
    </div>
  );
}

/**
 * 一台设备 (仿哪吒 / Komari 探针卡, #186): 头部在线点 (在线时呼吸), 主机名, 系统 · 架构 · 核数, CPU 温度;
 * 中间 CPU / 内存 / 磁盘 三条细进度条; 底部 上下行网速, 负载, 运行时长; 最下一条最近心跳与可用率。离线整张变灰。
 */
function Device({
  h,
  online,
  onContextMenu,
}: {
  h: HostCard;
  online: boolean;
  onContextMenu: (e: MouseEvent) => void;
}) {
  const v = h.last?.values ?? {};
  const temp = v[FIELD_TEMP];
  const beats = [...(h.beats ?? "")].slice(-BEATS_SHOWN);
  const now = Date.now();
  const sys = [h.info.os, h.info.arch, h.info.cores ? `${h.info.cores} 核` : ""].filter(Boolean).join(" · ");
  return (
    <a
      href={href({ name: "res", tab: "hosts", id: h.subject })}
      onContextMenu={onContextMenu}
      className={`aioa-rise group flex flex-col gap-2.5 rounded-xl border border-border bg-card/40 p-3 transition-all hover:-translate-y-px hover:border-foreground/15 hover:shadow-sm ${online ? "" : "opacity-60"}`}
    >
      <div className="flex items-center gap-2">
        <span className="relative flex size-2 shrink-0">
          {online && <span className="absolute inline-flex size-full animate-ping rounded-full opacity-60" style={{ background: TONE.success }} />}
          <span className="relative inline-flex size-2 rounded-full" style={{ background: online ? TONE.success : TONE.muted }} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium leading-tight">{h.info.hostname ?? h.subject}</span>
          {sys && <span className="block truncate text-[11px] leading-tight text-muted-foreground">{sys}</span>}
        </span>
        {online && temp !== undefined ? (
          <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs tabular-nums" style={{ color: heat(temp, TEMP_WARN, TEMP_HOT) }}>
            {Math.round(temp)}°C
          </span>
        ) : (
          !online && <span className="text-[11px] text-muted-foreground">离线 · {shortTime(h.seen)}</span>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Meter label="CPU" value={online ? v[FIELD_CPU] : undefined} />
        <Meter label="内存" value={online ? v[FIELD_MEM] : undefined} sub={size(h.info.memTotal)} />
        <Meter label="磁盘" value={online ? v[FIELD_DISK] : undefined} sub={size(h.info.diskTotal)} />
      </div>
      {online && (
        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums text-muted-foreground">
          <span title="上行">↑ {rate(v[FIELD_TX])}</span>
          <span title="下行">↓ {rate(v[FIELD_RX])}</span>
          {v[FIELD_LOAD] !== undefined && <span title="负载">L {v[FIELD_LOAD]!.toFixed(2)}</span>}
          {h.info.bootAt && <span className="ml-auto font-sans">运行 {uptime(h.info.bootAt, now)}</span>}
        </div>
      )}
      <div className="flex items-center gap-2">
        <div className="flex h-1 flex-1 gap-px">
          {beats.map((c, i) => (
            <span key={i} className="flex-1 rounded-[1px]" style={{ background: BEAT[c] ?? BEAT.n }} />
          ))}
        </div>
        {h.avail !== undefined && <span className="text-[10px] text-muted-foreground tabular-nums">{h.avail.toFixed(1)}%</span>}
      </div>
    </a>
  );
}

export function CfToday({ className }: { className?: string }) {
  const r = useOnce("cf-usage", () => api<CfUsage>(PATH_CF_USAGE));
  const u = r.data;
  const items = [...(u?.items ?? [])]
    .sort((a, b) => b.used / (b.limit || 1) - a.used / (a.limit || 1))
    .slice(0, QUOTAS_SHOWN);
  return (
    <KitBlock
      title="CF 今天"
      icon={<GQuota />}
      hint={
        u?.at
          ? `最紧的 ${QUOTAS_SHOWN} 项 · ${shortTime(u.at)}`
          : "UTC 0 点重置"
      }
      className={className}
      action={<More to={href({ name: "res", tab: "cf" })} label="详情" />}
    >
      {!u && !r.error && <KitLoading height={128} />}
      {r.error && <KitQuiet icon={<Cloud />}>{r.error}</KitQuiet>}
      {u && !u.configured && (
        <KitQuiet icon={<Cloud />}>服务端没有配置 CF 读取令牌</KitQuiet>
      )}
      {items.map((it) => {
        const pct = (it.used / (it.limit || 1)) * PCT;
        return (
          <div key={it.key} className="flex flex-col gap-1.5 py-1">
            <div className="flex items-baseline justify-between text-sm">
              <span className="truncate">{it.label}</span>
              <span
                className="font-mono tabular-nums"
                style={{ color: heat(pct, LOAD_WARN, LOAD_HOT) }}
              >
                {pct.toFixed(1)}%
              </span>
            </div>
            <Progress value={Math.min(PCT, pct)} className="h-1" />
          </div>
        );
      })}
    </KitBlock>
  );
}

function More({ to, label }: { to: string; label: string }) {
  return (
    <Button asChild size="xs" variant="ghost">
      <a href={to}>
        {label}
        <ChevronRight />
      </a>
    </Button>
  );
}
