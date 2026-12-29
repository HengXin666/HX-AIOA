import type { HostCard } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Activity, ArrowDown, ArrowUp, Clock, Cpu, Ellipsis, ExternalLink, Gauge, HardDrive, MemoryStick, ShieldCheck } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { NavLink } from "../../app/nav-link";
import { KIT_DOT, KIT_TEXT, TONE, tint } from "../kit";
import { HOST_POINT, hostFace, ipFamily, loadPct, mbpsOf, PROBE_TONE, sinceOf, upDays, usageTone, USAGE_WARN, type HostFace, type HostVals } from "./host-model";
import { AlertChip, pctOf } from "./host-parts";

// 主机卡 (#34257, 按 dstatus 首页图重写, 卡片网格的一格, 切点 ui.res.hosts.card):
// 卡头 名称 + 详情链接 + IPv4/IPv6 + 系统 + 在线点 + ⋯; 2 列指标格 (CPU / 内存 / 磁盘 / 负载, 百分比 + 细条); ↓↑ 网速; 24h 心跳细格条 + 在线率; 卡脚 在线 N天 + 探针版本; 有告警 / 待处理时最底一排标签。
// 图里有我们没数据的 (国旗 / 月度流量 / 累计流量 / 延迟 / 丢包 / 到期 / 标签) 不画, 不拿别的数凑; 月度流量那格换成负载 (负载 / 核数)
// 指标条按项着色 (CPU 蓝, 内存紫, 磁盘绿, 负载青), 到 80% 黄, 90% 红; 离线卡变暗加斜纹, 留最后读数
const METER_COLOR = { cpu: TONE.primary, mem: TONE.accent, disk: TONE.success, load: TONE.teal } as const;
const BEAT_COLOR: Record<string, string> = { g: TONE.success, y: TONE.warning, r: TONE.danger };
const STRIPES = `repeating-linear-gradient(135deg, transparent 0 10px, ${tint(TONE.muted, 10)} 10px 20px)`;

/** 卡脚的已运行: 满一天写 "51天", 不满写 "3小时" / "12分"; 没开机时间 "-" */
export function upShort(bootAt?: number, now = Date.now()): string {
  const d = upDays(bootAt, now);
  if (bootAt === undefined || d === undefined) return "-";
  if (d >= 1) return `${d}天`;
  const min = Math.max(0, Math.floor((now - bootAt) / 60_000));
  return min >= 60 ? `${Math.floor(min / 60)}小时` : `${min}分`;
}

export const osShort = (os?: string): string | undefined => os?.split(/[\s/]+/)[0] || undefined;

export type TileProps = { h: HostCard; online: boolean; v: HostVals; href?: string; onMenu?: (e: MouseEvent) => void; extra?: ReactNode };

export function HostTile({ h, online, v, href, onMenu, extra }: TileProps) {
  const face = hostFace(h, online, v);
  const off = face.state === "offline";
  const up = off ? "-" : upShort(h.info.bootAt);
  const tags = face.alerts.length > 0 || off || Boolean(extra);
  return (
    <div
      className={`relative flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card p-3.5 transition-colors ${href ? "hover:border-ring/60" : ""}`}
      style={off ? { backgroundImage: STRIPES } : undefined}
      data-point={HOST_POINT.card}
      data-host-state={face.state}
      onContextMenu={onMenu}
    >
      <TileHead h={h} face={face} href={href} onMenu={onMenu} />
      <div className={`grid grid-cols-2 gap-x-4 gap-y-2.5 ${off ? "opacity-55" : ""}`}>
        <Meter icon={<Cpu />} label="CPU" value={pctOf(v.cpu)} pct={v.cpu} color={METER_COLOR.cpu} />
        <Meter icon={<MemoryStick />} label="内存" value={pctOf(v.mem)} pct={v.mem} color={METER_COLOR.mem} />
        <Meter icon={<HardDrive />} label="磁盘" value={pctOf(v.disk)} pct={v.disk} color={METER_COLOR.disk} />
        <Meter
          icon={<Gauge />}
          label="负载"
          value={v.load === undefined ? "-" : v.load.toFixed(2)}
          hint={h.info.cores ? `负载 / ${h.info.cores} 核` : undefined}
          pct={loadPct(v.load, h.info.cores)}
          color={METER_COLOR.load}
        />
        <Rate dir="down" kbps={v.rx} />
        <Rate dir="up" kbps={v.tx} />
      </div>
      <Beats beats={h.beats} avail={h.avail} dim={off} />
      <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-xs">
        <span className="flex items-center gap-1.5 text-muted-foreground [&>svg]:size-3.5">
          <Clock />
          在线
        </span>
        <span className={`font-mono font-semibold tabular-nums ${up === "-" ? "text-muted-foreground" : KIT_TEXT.primary}`}>{up}</span>
        <span className="mx-3 h-3 w-px bg-border" aria-hidden />
        <span className="flex items-center gap-1.5 text-muted-foreground [&>svg]:size-3.5">
          <ShieldCheck />
          探针
        </span>
        <span className={`font-mono font-semibold tabular-nums ${KIT_TEXT[PROBE_TONE[face.probe.kind]]}`}>{face.probe.text}</span>
      </div>
      {tags && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <AlertChip subject={h.subject} face={face} seen={h.seen} link={Boolean(href)} />
          {extra}
        </div>
      )}
    </div>
  );
}

/** 卡头: 名称 (撑满整卡的链接) + 详情图标 + IPv4/IPv6 + 系统 + 在线点 (离线写 "离线 3 小时") + ⋯ 菜单 */
function TileHead({ h, face, href, onMenu }: { h: HostCard; face: HostFace; href?: string; onMenu?: (e: MouseEvent) => void }) {
  const ip = ipFamily(h.info.ip);
  const os = osShort(h.info.os);
  const off = face.state === "offline";
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {href ? (
        <NavLink href={href} className="min-w-0 truncate text-sm font-semibold after:absolute after:inset-0 after:rounded-xl" title={h.subject}>
          {h.subject}
        </NavLink>
      ) : (
        <span className="min-w-0 truncate text-sm font-semibold">{h.subject}</span>
      )}
      <ExternalLink aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      {ip && (
        <span className="shrink-0 rounded-md border px-1.5 text-[11px] leading-[18px] font-medium" style={{ color: TONE.primary, borderColor: tint(TONE.primary, 45), background: tint(TONE.primary, 12) }} title={h.info.ip}>
          {ip}
        </span>
      )}
      {os && (
        <span className="max-w-20 shrink-0 truncate text-[11px] text-muted-foreground" title={[h.info.os, h.info.arch].filter(Boolean).join(" ")}>
          {os}
        </span>
      )}
      <span
        aria-label={off ? `离线 ${sinceOf(h.seen)}` : face.state === "empty" ? "在线, 等读数" : "在线"}
        title={off ? `离线 ${sinceOf(h.seen)}` : undefined}
        className="size-2 shrink-0 rounded-full"
        style={{ background: KIT_DOT[off ? "muted" : face.state === "empty" ? "warning" : "success"] }}
      />
      {onMenu && (
        <Button variant="ghost" size="icon" aria-label="更多" className="relative z-10 ml-auto size-6 shrink-0 text-muted-foreground" onClick={onMenu}>
          <Ellipsis />
        </Button>
      )}
    </div>
  );
}

/** 一格指标: 图标 + 名字 + 右边读数, 下面 6px 条; 条的颜色按项, 到 80% 黄 90% 红 */
export function Meter({ icon, label, value, hint, pct, color }: { icon: ReactNode; label: string; value: string; hint?: string; pct?: number; color: string }) {
  const tone = usageTone(pct);
  const bar = pct === undefined ? undefined : pct >= USAGE_WARN ? KIT_DOT[tone] : color;
  return (
    <div className="flex min-w-0 flex-col gap-1.5" title={hint}>
      <div className="flex min-w-0 items-center gap-1.5 text-xs">
        <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground [&>svg]:size-3.5">
          {icon}
          {label}
        </span>
        <span className={`ml-auto truncate font-mono font-semibold tabular-nums ${tone === "danger" || tone === "warning" ? KIT_TEXT[tone] : ""}`}>
          {value}
        </span>
      </div>
      <span className="block h-1.5 w-full overflow-hidden rounded-full bg-muted">
        {bar && <span className="block h-full rounded-full" style={{ width: `${Math.max(2, Math.min(100, pct ?? 0))}%`, background: bar }} />}
      </span>
    </div>
  );
}

/** 网速一格: ↓ 绿 / ↑ 蓝, 读数 Mbps 大字 */
export function Rate({ dir, kbps }: { dir: "down" | "up"; kbps?: number }) {
  const r = mbpsOf(kbps);
  const color = dir === "down" ? TONE.success : TONE.primary;
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="text-muted-foreground [&>svg]:size-3.5" aria-label={dir === "down" ? "下载" : "上传"}>
        {dir === "down" ? <ArrowDown /> : <ArrowUp />}
      </span>
      <span className="ml-auto truncate font-mono text-[15px] font-semibold tabular-nums" style={kbps === undefined ? undefined : { color }}>
        {r.num}
      </span>
      {r.unit && <span className="shrink-0 text-[10px] text-muted-foreground">{r.unit}</span>}
    </div>
  );
}

/** 24 小时心跳细格条 + 在线率 (图里的延迟 / 丢包条我们没数据, 用探针心跳) */
export function Beats({ beats, avail, dim }: { beats?: string; avail?: number; dim?: boolean }) {
  const cells = [...(beats ?? "")];
  const tone = avail === undefined ? "muted" : avail < 95 ? "danger" : avail < 99 ? "warning" : "success";
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${dim ? "opacity-55" : ""}`}>
      <div className="flex items-center gap-1.5 text-xs">
        <span className="flex items-center gap-1.5 text-muted-foreground [&>svg]:size-3.5">
          <Activity />
          心跳 24h
        </span>
        <span className={`ml-auto font-mono font-semibold tabular-nums ${KIT_TEXT[tone]}`}>{avail === undefined ? "-" : `${avail.toFixed(1)}%`}</span>
      </div>
      <span className="flex h-2 w-full gap-[2px]" aria-label="24 小时心跳">
        {cells.length ? (
          cells.map((c, i) => <span key={i} className="flex-1 rounded-[1px]" style={{ background: BEAT_COLOR[c] ?? "var(--muted)" }} />)
        ) : (
          <span className="flex-1 rounded-[1px] bg-muted" />
        )}
      </span>
    </div>
  );
}
