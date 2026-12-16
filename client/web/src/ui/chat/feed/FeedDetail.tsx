import { feedSeriesStats, feedSeriesTimes, feedValueText, type FeedSeries, type FeedVerdict, type ViewNode } from "@hx-aioa/protocol";
import { Lightbulb } from "lucide-react";
import { clock, monthDay } from "../../../core/feed-items";
import { feedOpen } from "../../../core/feed-open";
import { sparkShape } from "../../../core/pview-fmt";
import { KIT_TEXT, KitCombo, KitFacts, KitNotice, KitSpark, KitStats, TONE, type KitComboDot, type KitComboRef } from "../../kit";
import { StaticNodes } from "../../pview/PluginView";

// 信息流条目的依据 (#666): 卡片上一条迷你走势与三个数 (切点 ui.feed.series), 展开后 (切点 ui.feed.detail) 判词, 关键数字, 带坐标的折线与只读详情节点;
// 低点 / 高点处处叫 "最低" / "最高", 推送方给的参考线名 (如 "目标价") 只画在图里
const SPARK_H = 36;
const CHART_H = 220;
const AXIS_W = 64;
const X_TICKS = 6;
const LINE = "v";
const DAY_MS = 86_400_000;
const DAYS_FOR_DATE = 2;

const LOW = "最低";
const HIGH = "最高";
const pct = (x: number) => `${x > 0 ? "+" : ""}${Math.round(x * 100)}%`;
const toneOfChange = (x: number) => (x > 0 ? "warning" : x < 0 ? "success" : "muted");

/** 时刻标签: 跨两天以上写月-日, 否则写时:分; 都补零, 同安卓 FeedDeep.stamps。 */
function stampsOf(s: FeedSeries): string[] | null {
  const times = feedSeriesTimes(s);
  if (!times) return null;
  const byDay = times.at(-1)! - times[0]! >= DAYS_FOR_DATE * DAY_MS;
  return times.map((t) => {
    const d = new Date(t);
    return byDay ? monthDay(d) : clock(d);
  });
}

/** 收起时: 迷你走势 (悬停读数: 时刻或第几个点 + 数值, #710) + 现价 / 最低 / 变化。 */
export function SeriesMini({ s, verdict }: { s: FeedSeries; verdict?: FeedVerdict }) {
  const st = feedSeriesStats(s);
  const stamps = stampsOf(s);
  const color = verdict?.tone && verdict.tone !== "default" ? TONE[verdict.tone] : TONE.primary;
  return (
    <div className="flex flex-col gap-1.5" data-feed-spark>
      <KitSpark values={s.values} shape={sparkShape(s.values)} color={color} height={SPARK_H} tipLabel={(i) => stamps?.[i] ?? `第 ${i + 1} 个点`} tipValue={(v) => `${s.label ?? "数值"} ${feedValueText(s, v)}`} />
      <KitFacts
        items={[
          { label: s.label ?? "现在", value: feedValueText(s, st.last) },
          { label: LOW, value: feedValueText(s, st.min) },
          { label: "变化", value: pct(st.change), tone: toneOfChange(st.change) },
        ]}
      />
    </div>
  );
}

/** 展开后的折线: 纵轴按数据范围取整, low / high 是参考线, 最后一个点标出现价。 */
export function SeriesChart({ s }: { s: FeedSeries }) {
  const st = feedSeriesStats(s);
  const stamps = stampsOf(s);
  const n = s.values.length;
  const at = (edge: number) => stamps?.[Math.min(edge, n - 1)] ?? String(edge + 1);
  const refs: KitComboRef[] = [
    ...(s.low ? [{ value: s.low.value, label: `${s.low.label ?? LOW} ${feedValueText(s, s.low.value)}`, color: TONE.success }] : []),
    ...(s.high ? [{ value: s.high.value, label: `${s.high.label ?? HIGH} ${feedValueText(s, s.high.value)}`, color: TONE.danger }] : []),
  ];
  const dots: KitComboDot[] = [{ at: n - 1, value: st.last, label: feedValueText(s, st.last) }];
  const every = Math.max(1, Math.ceil(n / X_TICKS));
  return (
    <KitCombo
      data={s.values.map((v, i) => ({ [LINE]: v, t: stamps?.[i] ?? "" }))}
      bars={[]}
      lines={[{ key: LINE, label: s.label ?? "数值", color: TONE.primary }]}
      refs={refs}
      dots={dots}
      domain="data"
      ticks={Array.from({ length: Math.floor((n - 1) / every) + 1 }, (_, i) => i * every)}
      xFormatter={at}
      lineFormatter={(v) => feedValueText(s, v)}
      tipLabel={(r) => String(r.t)}
      tipValue={(_, v) => feedValueText(s, v)}
      height={CHART_H}
      axisWidth={AXIS_W}
      legend={false}
    />
  );
}

/** 展开区: 判词提示 (中性卡, 语气色只在图标与标题, 同安卓 KitNotice), 走势的关键数字与折线, 推送方给的详情节点; 详情里的链接与图片经切点 ui.feed.open。 */
export function FeedDetail({ itemKey, series, verdict, detail }: { itemKey: string; series?: FeedSeries; verdict?: FeedVerdict; detail?: ViewNode[] }) {
  const st = series && feedSeriesStats(series);
  const stamps = series && stampsOf(series);
  const when = (i: number) => (stamps ? ` (${stamps[i]})` : "");
  return (
    <div className="flex min-w-0 flex-col gap-4 pt-1">
      {verdict?.note && (
        <KitNotice tone="default" icon={<Lightbulb className={KIT_TEXT[verdict.tone ?? "default"]} />} title={<span className={KIT_TEXT[verdict.tone ?? "default"]}>建议: {verdict.text}</span>}>
          {verdict.note}
        </KitNotice>
      )}
      {series && st && (
        <>
          <KitStats
            items={[
              { label: series.label ?? "现在", value: feedValueText(series, st.last) },
              { label: `${LOW}${when(st.minAt)}`, value: feedValueText(series, st.min), tone: "success" },
              { label: `${HIGH}${when(st.maxAt)}`, value: feedValueText(series, st.max), tone: "danger" },
              { label: "比起点", value: pct(st.change), tone: toneOfChange(st.change) },
            ]}
          />
          <SeriesChart s={series} />
        </>
      )}
      {detail && <StaticNodes nodes={detail} onOpen={(t) => feedOpen({ key: itemKey, ...t })} />}
    </div>
  );
}
