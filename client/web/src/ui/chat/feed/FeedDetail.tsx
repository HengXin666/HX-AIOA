import { feedPct, feedPointName, feedPointTip, feedSeriesStats, feedSeriesTimes, feedStepText, feedValueText, type FeedSeries, type FeedVerdict, type ViewNode } from "@hx-aioa/protocol";
import { Lightbulb } from "lucide-react";
import { clock, monthDay } from "../../../core/feed-items";
import { feedOpen } from "../../../core/feed-open";
import { sparkShape } from "../../../core/pview-fmt";
import { KIT_TEXT, KitCombo, KitFacts, KitNotice, KitSpark, KitStats, TONE, type KitComboDot, type KitComboRef } from "../../kit";
import { StaticNodes } from "../../pview/PluginView";

// 信息流条目的依据 (#666): 卡片上一条迷你走势与三个数 (切点 ui.feed.series), 展开后 (切点 ui.feed.detail) 判词, 关键数字, 带坐标的折线与只读详情节点;
// 低点 / 高点处处叫 "最低" / "最高", 推送方给的参考线名 (如 "目标价") 只画在图里
const SPARK_H = 36;
const CHART_H = 180;
const AXIS_W = 64;
const X_TICKS = 6;
const LINE = "v";
const DAY_MS = 86_400_000;
const DAYS_FOR_DATE = 2;

const LOW = "最低";
const HIGH = "最高";
const pct = feedPct;
const toneOfChange = (x: number) => (x > 0 ? "warning" : x < 0 ? "success" : "muted");
/** 变化写明基准 (#851 盲审: 标题写 "比高点回落", 指标写 "+5%" 却不说比谁, 看着自相矛盾): 有日期写 "比 12-07", 否则 "比起点"。 */
const changeLabel = (stamps: string[] | null | undefined) => (stamps?.[0] ? `比 ${stamps[0]}` : "比起点");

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

/** 走势线色: 判词语气色, 没有判词是主色; 卡片迷你图与展开后的大图同一种 (#727)。 */
const seriesColor = (verdict?: FeedVerdict) => (verdict?.tone && verdict.tone !== "default" ? TONE[verdict.tone] : TONE.primary);

/** 收起时: 迷你走势 (起点空心, 最低点绿, 最后实心, 参考线虚线; 悬停读数 "日期 · 数值 · 环比", #710) + 起止日期 + 现在 / 最低 / 最高 / 变化; 同安卓 FeedSeriesMini。 */
export function SeriesMini({ s, verdict }: { s: FeedSeries; verdict?: FeedVerdict }) {
  const st = feedSeriesStats(s);
  const stamps = stampsOf(s);
  const n = s.values.length;
  const color = seriesColor(verdict);
  // 参考线只画与最低 / 最高不重合的 (目标价一类); 重合的已由最低点与下面的数说了
  const refs = [s.low, s.high].filter((r) => r !== undefined && r.value !== st.min && r.value !== st.max).map((r) => ({ value: r!.value, label: `${r!.label ?? ""} ${feedValueText(s, r!.value)}`.trim() }));
  return (
    <div className="flex flex-col gap-1" data-feed-spark>
      <KitSpark values={s.values} shape={refs.length ? s.values : sparkShape(s.values)} color={color} height={SPARK_H} refs={refs} lowAt={st.minAt} tip={(i) => feedPointTip(s, i, stamps?.[i])} />
      {stamps && (
        <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
          <span>{feedPointName(n, 0, stamps[0])}</span>
          <span>{feedPointName(n, n - 1, stamps[n - 1])}</span>
        </div>
      )}
      <KitFacts
        items={[
          { label: s.label ?? "现在", value: feedValueText(s, st.last) },
          { label: LOW, value: feedValueText(s, st.min), tone: "success" },
          { label: HIGH, value: feedValueText(s, st.max) },
          { label: changeLabel(stamps), value: pct(st.change), tone: toneOfChange(st.change) },
        ]}
      />
    </div>
  );
}

/** 大图读数: 数值后跟环比 (第一个点没有, 写法同迷你图气泡 feedStepText)。 */
function tipWithStep(s: FeedSeries, v: number, i: number): string {
  return [feedValueText(s, v), ...feedStepText(s, i)].join(" · ");
}

/** 展开后的折线: 纵轴按数据范围取整, low / high 是参考线, 最后一个点标出现价; 线色同卡片迷你图。 */
export function SeriesChart({ s, verdict }: { s: FeedSeries; verdict?: FeedVerdict }) {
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
      data={s.values.map((v, i) => ({ [LINE]: v, i, t: feedPointName(n, i, stamps?.[i]) }))}
      bars={[]}
      lines={[{ key: LINE, label: s.label ?? "数值", color: seriesColor(verdict) }]}
      refs={refs}
      dots={dots}
      domain="data"
      ticks={Array.from({ length: Math.floor((n - 1) / every) + 1 }, (_, i) => i * every)}
      xFormatter={at}
      lineFormatter={(v) => feedValueText(s, v)}
      tipLabel={(r) => String(r.t)}
      tipValue={(_, v, r) => tipWithStep(s, v, Number(r.i))}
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
              { label: changeLabel(stamps), value: pct(st.change), tone: toneOfChange(st.change) },
            ]}
          />
          <SeriesChart s={series} verdict={verdict} />
        </>
      )}
      {detail && <StaticNodes nodes={detail} onOpen={(t) => feedOpen({ key: itemKey, ...t })} />}
    </div>
  );
}
