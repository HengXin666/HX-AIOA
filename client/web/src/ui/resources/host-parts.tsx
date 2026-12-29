import { FIELD_CPU, FIELD_DISK, FIELD_LOAD, FIELD_MEM, FIELD_RX, FIELD_TEMP, FIELD_TX, PROBE_VERSION, type HostCard } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { AlertTriangle, PowerOff } from "lucide-react";
import { Fragment, useEffect, useReducer } from "react";
import { NavLink } from "../../app/nav-link";
import { link } from "../../app/router";
import { resources } from "../../core/resources";
import { KIT_DOT, KIT_TEXT, TONE, tint, type KitTone } from "../kit";
import { alertText, HOST_POINT, PROBE_TONE, sinceOf, usageTone, type AlertField, type HostFace, type HostVals } from "./host-model";

// 主机墙三种排法 (行 / 卡片 / 表格) 共用的小件: 读数, 探针版本标, 细进度条, 迷你心跳
const PCT = 100;
const GIB = 1024 ** 3;
const HOUR = 3_600_000;
// 行与表格里的心跳只画最近这么多格
export const MINI_BEATS = 24;
const BEAT_COLOR: Record<string, string> = { g: TONE.success, y: TONE.warning, r: TONE.danger, n: "var(--muted)" };
const BADGE_DOT = { default: "muted", muted: "muted", primary: "info", success: "success", warning: "warning", danger: "destructive" } as const satisfies Record<KitTone, string>;

/** 一台主机的最新读数: 实时推送优先, 没到时用卡片里的最后快照 */
export function valsOf(h: HostCard): HostVals {
  const buf = resources.buffer(h.subject);
  const last = (f: string) => buf.values(f).filter(Number.isFinite).at(-1) ?? h.last?.values?.[f];
  return { cpu: last(FIELD_CPU), mem: last(FIELD_MEM), disk: last(FIELD_DISK), load: last(FIELD_LOAD), rx: last(FIELD_RX), tx: last(FIELD_TX), temp: last(FIELD_TEMP) };
}

/** 整面墙的读数: 任一台有新推送就重画, 汇总与排序都按同一份 */
export function useWallVals(list: readonly HostCard[]): (h: HostCard) => HostVals {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const key = list.map((h) => h.subject).join("\n");
  useEffect(() => {
    const offs = key ? key.split("\n").map((s) => resources.buffer(s).changed.on(() => bump())) : [];
    return () => offs.forEach((off) => off());
  }, [key]);
  return valsOf;
}

/** 探针版本标: 最新绿点, 可更新黄点, 早期探针红点, 不知道灰点 */
export function ProbeChip({ probe }: { probe: HostFace["probe"] }) {
  return (
    <Badge variant="outline" dot={BADGE_DOT[PROBE_TONE[probe.kind]]} className="shrink-0 tabular-nums" title={probe.kind === "stale" ? `可更新到 v${PROBE_VERSION}` : undefined}>
      {probe.text}
    </Badge>
  );
}

/** 主机详情的地址; field 给了就打开后定位到那张走势 (#/res/hosts/<探针名>/<cpu|mem|disk|temp>) */
export const hostHref = (subject: string, field?: AlertField): string => (field ? link("res", "hosts", subject, field) : link("res", "hosts", subject));

const CHIP = "gap-1.5 px-2 font-medium tabular-nums [&>svg]:size-3";
const chipStyle = (color: string) => ({ background: tint(color, 14), borderColor: tint(color, 40) });

/** 告警标: 只按最新读数, 一个标列出各项 ("磁盘 96.8% · CPU 91.5%"), 点哪一项进详情并定位到那张走势; 离线主机给 "离线 3 小时" (切点 ui.res.hosts.alert) */
export function AlertChip({ subject, face, seen, link: linked = true }: { subject: string; face: HostFace; seen: number; link?: boolean }) {
  if (face.state === "offline") {
    const text = `离线 ${sinceOf(seen)}`;
    return (
      <Badge variant="outline" className={`${CHIP} ${KIT_TEXT.muted}`} data-point={HOST_POINT.alert}>
        <PowerOff />
        {linked ? (
          <NavLink href={hostHref(subject)} className="relative z-10 hover:underline">
            {text}
          </NavLink>
        ) : (
          text
        )}
      </Badge>
    );
  }
  if (!face.alerts.length) return null;
  const tone: KitTone = face.alerts.some((a) => a.tone === "danger") ? "danger" : "warning";
  return (
    <Badge variant="outline" className={`${CHIP} ${KIT_TEXT[tone]}`} style={chipStyle(KIT_DOT[tone])} data-point={HOST_POINT.alert} title="按最新读数: 80% 起黄, 90% 起红, 温度 85°C 起红">
      <AlertTriangle />
      {face.alerts.map((a, i) => (
        <Fragment key={a.field}>
          {i > 0 && <span aria-hidden className="opacity-50">·</span>}
          {linked ? (
            <NavLink href={hostHref(subject, a.field)} className={`relative z-10 hover:underline ${KIT_TEXT[a.tone]}`}>
              {alertText(a)}
            </NavLink>
          ) : (
            <span className={KIT_TEXT[a.tone]}>{alertText(a)}</span>
          )}
        </Fragment>
      ))}
    </Badge>
  );
}

/** 3px 细条, 颜色按用量档 (80 留意, 90 严重) */
export function MiniBar({ pct, muted }: { pct?: number; muted?: boolean }) {
  return (
    <span className="block h-[3px] w-full overflow-hidden rounded-full bg-muted">
      <span className="block h-full rounded-full" style={{ width: `${Math.min(PCT, pct ?? 0)}%`, background: KIT_DOT[muted ? "muted" : usageTone(pct)] }} />
    </span>
  );
}

/** 最近 MINI_BEATS 格心跳, 挤成一条 */
export function MiniBeats({ beats }: { beats?: string }) {
  const cells = [...(beats ?? "")].slice(-MINI_BEATS);
  if (!cells.length) return <span className="block h-2.5 w-full rounded-[2px] bg-muted" />;
  return (
    <span className="flex h-2.5 w-full gap-px" aria-label="最近心跳">
      {cells.map((c, i) => (
        <span key={i} className="flex-1 rounded-[1px]" style={{ background: BEAT_COLOR[c] ?? BEAT_COLOR.n }} />
      ))}
    </span>
  );
}

/** 用量百分比, 一位小数 */
export const pctOf = (n?: number) => (n === undefined ? "-" : `${n.toFixed(1)}%`);

// 外观页预览用的两台示例主机: 一台正常, 一台磁盘吃紧 (只有字段, 不连任何探针)
const NOW = Date.now();
const SAMPLE_BEATS = "g".repeat(MINI_BEATS - 6) + "gyggrg";
export const HOST_SAMPLES: HostCard[] = [
  {
    subject: "示例-web",
    online: true,
    seen: NOW,
    avail: 99.9,
    beats: "g".repeat(MINI_BEATS),
    info: { hostname: "web", os: "Ubuntu 24.04", arch: "x64", cores: 4, memTotal: 8 * GIB, diskTotal: 160 * GIB, bootAt: NOW - 30 * 24 * HOUR, pv: PROBE_VERSION },
    last: { ts: NOW, values: { [FIELD_CPU]: 18.2, [FIELD_MEM]: 46.5, [FIELD_DISK]: 38.1, [FIELD_LOAD]: 0.42, [FIELD_RX]: 320, [FIELD_TX]: 96 } },
  },
  {
    subject: "示例-db",
    online: true,
    seen: NOW,
    avail: 97.4,
    beats: SAMPLE_BEATS,
    info: { hostname: "db", os: "Debian 12", arch: "arm64", cores: 8, memTotal: 32 * GIB, diskTotal: 512 * GIB, bootAt: NOW - 6 * 24 * HOUR, pv: PROBE_VERSION - 1 },
    last: { ts: NOW, values: { [FIELD_CPU]: 42.7, [FIELD_MEM]: 83.4, [FIELD_DISK]: 95.6, [FIELD_LOAD]: 3.1, [FIELD_RX]: 2048, [FIELD_TX]: 760 } },
  },
];
