import { Cpu, Gauge, HardDrive, MemoryStick } from "lucide-react";
import { NavLink } from "../../app/nav-link";
import { KIT_DOT, KIT_TEXT, TONE } from "../kit";
import { HOST_POINT, hostFace, ipFamily, loadPct, PROBE_TONE, sinceOf } from "./host-model";
import { AlertChip, pctOf } from "./host-parts";
import { Beats, Meter, osShort, Rate, upShort, type TileProps } from "./HostTile";

// 列表排法 (#34257, dstatus 的列表切换): 一台一行, 与卡片同一套格子 (指标 / 网速 / 心跳 / 在线天数 / 探针), 只是横排; 切点 ui.res.hosts.row
const COLS = "grid-cols-[minmax(10rem,14rem)_repeat(4,minmax(0,1fr))_repeat(2,minmax(6.5rem,0.8fr))_minmax(0,1.3fr)_minmax(4rem,auto)]";

export function HostLine({ h, online, v, href, onMenu, extra }: TileProps) {
  const face = hostFace(h, online, v);
  const off = face.state === "offline";
  const ip = ipFamily(h.info.ip);
  const up = off ? "-" : upShort(h.info.bootAt);
  return (
    <div
      className={`relative grid min-w-0 items-center gap-4 rounded-xl border border-border bg-card px-3.5 py-2.5 transition-colors ${COLS} ${href ? "hover:border-ring/60" : ""}`}
      data-point={HOST_POINT.row}
      data-host-state={face.state}
      onContextMenu={onMenu}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="size-2 shrink-0 rounded-full" style={{ background: KIT_DOT[off ? "muted" : face.state === "empty" ? "warning" : "success"] }} />
          {href ? (
            <NavLink href={href} className="min-w-0 truncate text-sm font-semibold after:absolute after:inset-0 after:rounded-xl">
              {h.subject}
            </NavLink>
          ) : (
            <span className="min-w-0 truncate text-sm font-semibold">{h.subject}</span>
          )}
          {ip && (
            <span className="shrink-0 text-[11px] font-medium" style={{ color: TONE.primary }}>
              {ip}
            </span>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 pl-3.5 text-[11px] text-muted-foreground">
          <span className="truncate">{off ? `离线 ${sinceOf(h.seen)}` : osShort(h.info.os) ?? "-"}</span>
        </div>
      </div>
      <div className={`contents ${off ? "[&>*]:opacity-55" : ""}`}>
        <Meter icon={<Cpu />} label="CPU" value={pctOf(v.cpu)} pct={v.cpu} color={TONE.primary} />
        <Meter icon={<MemoryStick />} label="内存" value={pctOf(v.mem)} pct={v.mem} color={TONE.accent} />
        <Meter icon={<HardDrive />} label="磁盘" value={pctOf(v.disk)} pct={v.disk} color={TONE.success} />
        <Meter icon={<Gauge />} label="负载" value={v.load === undefined ? "-" : v.load.toFixed(2)} pct={loadPct(v.load, h.info.cores)} color={TONE.teal} />
        <Rate dir="down" kbps={v.rx} />
        <Rate dir="up" kbps={v.tx} />
        <Beats beats={h.beats} avail={h.avail} />
      </div>
      <div className="flex flex-col items-end gap-0.5 text-xs">
        <span className={`font-mono font-semibold tabular-nums ${up === "-" ? "text-muted-foreground" : KIT_TEXT.primary}`}>{up}</span>
        <span className={`font-mono whitespace-nowrap tabular-nums ${KIT_TEXT[PROBE_TONE[face.probe.kind]]}`}>{face.probe.text}</span>
      </div>
      {(face.alerts.length > 0 || extra) && (
        <div className="col-span-full -mt-1 flex min-w-0 flex-wrap items-center gap-1.5 pl-3.5">
          <AlertChip subject={h.subject} face={face} seen={h.seen} link={Boolean(href)} />
          {extra}
        </div>
      )}
    </div>
  );
}
