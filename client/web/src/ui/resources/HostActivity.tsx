import { FIELD_CPU, FIELD_DISK, FIELD_LOAD, FIELD_MEM, FIELD_RX, FIELD_TEMP, FIELD_TX, type HostCard } from "@hx-aioa/protocol";
import { AreaTrend } from "@hx/ui/data";
import { Progress } from "@hx/ui/ui/progress";
import { Activity, Cpu, LineChart, MemoryStick } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { CHART_FROM_ZERO, LOCALE } from "../../core/constants";
import { KIT_TEXT, KitBlock, KitFacts, KitQuiet, KitSection, KitStats, TONE, type KitTone } from "../kit";
import { shortTime } from "../ChatList";
import { BEAT_LABEL, beatsOf, cpuNote, DASH, rateOf, trendOf, uptimeOf, uptimeTone, usageTone, usedOf, type BeatState } from "./host-model";
import { useHostValues } from "./ProbeCard";

// 主机详情的活动卡与数据卡 (对照安卓 ResHostPage ActivityCard + ResHostTrends): CPU / 内存 / 磁盘 读数, 速率与在线率, 走势, 24 小时在线
const PROGRESS_TONE = { default: "default", muted: "default", primary: "default", success: "success", warning: "warning", danger: "destructive" } as const satisfies Record<KitTone, string>;
const BEAT_COLOR: Record<BeatState, string> = { up: TONE.success, slow: TONE.warning, down: TONE.danger, none: "var(--muted)" };
const BEAT_TONE: Record<BeatState, KitTone> = { up: "success", slow: "warning", down: "danger", none: "muted" };
const DAY_MS = 86_400_000;
const TREND_H = 180;
const TREND_POINTS = 120;
const HM = { hour: "2-digit", minute: "2-digit" } as const;
// 温度到这里留意 / 严重
const TEMP_WARN = 70;
const TEMP_HOT = 80;
const pct = (v: number) => `${v.toFixed(1)}%`;

function Readout({ label, value, unit, note, level }: { label: string; value: string; unit?: string; note?: string; level?: number }) {
  const tone = usageTone(level);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="flex items-baseline gap-1.5 tabular-nums">
        <span className={`text-2xl font-semibold tracking-tight ${level !== undefined ? KIT_TEXT[tone] : "text-muted-foreground"}`}>{value}</span>
        {unit && <span className="text-sm text-muted-foreground">{unit}</span>}
      </span>
      <Progress value={level ?? 0} size="sm" tone={PROGRESS_TONE[tone]} aria-label={label} />
      <span className="min-h-4 truncate text-xs text-muted-foreground">{note}</span>
    </div>
  );
}

/** 活动卡: 三格读数 + 一排速率与在线时长; 离线时整体压暗, 读数是最后快照。 */
export function HostActivity({ h, online }: { h: HostCard; online: boolean }) {
  const { last } = useHostValues(h);
  const info = h.info;
  const cpu = last(FIELD_CPU);
  const mem = last(FIELD_MEM);
  const disk = last(FIELD_DISK);
  const m = usedOf(mem, info.memTotal);
  const d = usedOf(disk, info.diskTotal);
  const temp = last(FIELD_TEMP);
  const up = h.avail;
  const seen = h.last?.ts ?? h.seen;
  return (
    <KitBlock title="活动" icon={<Activity />} hint={online ? `实时 · 最后上报 ${new Date(seen).toLocaleTimeString(LOCALE, HM)}` : `已离线 · 最后上报 ${shortTime(h.seen)}, 下面是最后一次的读数`}>
      <div className={`flex flex-col gap-5 ${online ? "" : "opacity-60"}`}>
        <div className="grid grid-cols-3 gap-8">
          <Readout label="CPU" value={cpu === undefined ? DASH : cpu.toFixed(1)} unit={cpu === undefined ? undefined : "%"} note={cpuNote(cpu, info.cores, last(FIELD_LOAD))} level={cpu} />
          <Readout label="内存" value={m.value} unit={m.total} note={m.free} level={mem} />
          <Readout label="磁盘" value={d.value} unit={d.total} note={d.free} level={disk} />
        </div>
        <KitStats
          items={[
            { label: "下行", value: rateOf(last(FIELD_RX)) },
            { label: "上行", value: rateOf(last(FIELD_TX)) },
            { label: "在线率 (24 小时)", value: up === undefined ? DASH : pct(up), tone: uptimeTone(up) },
            { label: "已运行", value: online && info.bootAt ? uptimeOf(info.bootAt) : DASH },
            {
              label: "温度",
              value: temp === undefined ? DASH : `${temp.toFixed(1)}°C`,
              tone: temp === undefined ? undefined : temp >= TEMP_HOT ? "danger" : temp >= TEMP_WARN ? "warning" : "success",
            },
          ]}
        />
      </div>
      <Beats h={h} online={online} />
    </KitBlock>
  );
}

/** 一张走势卡: 最近推来的点 (页面开着时探针每几秒一点), 摘要写在说明行。 */
function Trend({ h, field, title, icon, color, online }: { h: HostCard; field: string; title: string; icon: ReactNode; color: string; online: boolean }) {
  const { buf } = useHostValues(h);
  const values = buf.values(field);
  const sum = trendOf(values);
  const n = buf.ts.length;
  const data = useMemo(() => {
    const from = Math.max(0, values.length - TREND_POINTS);
    return values.slice(from).map((v, i) => ({ t: new Date(buf.ts[from + i]!).toLocaleTimeString(LOCALE, HM), [field]: Number.isFinite(v) ? Number(v.toFixed(1)) : null }));
  }, [n, field]);
  return (
    <KitBlock title={title} icon={icon} hint={sum ? `现在 ${pct(sum.last)} · 均值 ${pct(sum.avg)} · 峰值 ${pct(sum.peak)}` : "最近"}>
      {sum ? (
        <AreaTrend data={data} x="t" series={[{ key: field, label: title, color }]} domain={CHART_FROM_ZERO} height={TREND_H} valueFormatter={pct} />
      ) : (
        <KitQuiet icon={icon}>{online ? "等探针推送, 几秒后出图" : "探针离线, 没有实时数据"}</KitQuiet>
      )}
    </KitBlock>
  );
}

export function HostTrends({ h, online }: { h: HostCard; online: boolean }) {
  const { buf } = useHostValues(h);
  if (!trendOf(buf.values(FIELD_CPU)) && !trendOf(buf.values(FIELD_MEM)))
    return (
      <KitBlock title="走势" icon={<LineChart />}>
        <KitQuiet icon={<LineChart />}>{online ? "等探针推送, 几秒后出图" : "探针离线, 没有实时数据; 上线后页面开着就会出走势"}</KitQuiet>
      </KitBlock>
    );
  return (
    <div className="grid grid-cols-2 gap-4">
      <Trend h={h} field={FIELD_CPU} title="CPU 走势" icon={<Cpu />} color={TONE.teal} online={online} />
      <Trend h={h} field={FIELD_MEM} title="内存走势" icon={<MemoryStick />} color={TONE.amber} online={online} />
    </div>
  );
}

/** 24 小时在线: 每格一段时间的心跳状态, 左旧右新; 下面是各状态格数。 */
function Beats({ h, online }: { h: HostCard; online: boolean }) {
  const b = beatsOf(h.beats, h.avail);
  if (!b.cells.length) return null;
  const end = h.beatsAt ?? Date.now();
  const states = (Object.keys(BEAT_LABEL) as BeatState[]).filter((s) => b.count[s] > 0);
  return (
    <div className="mt-auto pt-3">
      <KitSection title="24 小时在线" summary={`${online ? "现在在线" : "已离线"} · 在线率 ${b.up === undefined ? DASH : pct(b.up)}`}>
        <div className="flex h-6 gap-0.5" role="img" aria-label="最近 24 小时心跳">
          {b.cells.map((c, i) => (
            <span key={i} title={BEAT_LABEL[c]} className="flex-1 rounded-[2px]" style={{ background: BEAT_COLOR[c] }} />
          ))}
        </div>
        <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground tabular-nums">
          <span>{new Date(end - DAY_MS).toLocaleTimeString(LOCALE, HM)}</span>
          <KitFacts items={states.map((s) => ({ label: BEAT_LABEL[s], value: `${b.count[s]} 格`, tone: BEAT_TONE[s] }))} />
          <span>现在</span>
        </div>
      </KitSection>
    </div>
  );
}
