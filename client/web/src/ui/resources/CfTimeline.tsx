import { CF_BUCKET_DEFAULT, CF_BUCKET_QUERY, CF_PRODUCT_LABEL, CF_PRODUCTS, type CfBucket, type CfProduct, type CfSeries, type CfTimeline, type CfUsage, PATH_CF_USAGE } from "@hx-aioa/protocol";
import { formatCompact } from "@hx/ui/data";
import { ChartColumn } from "lucide-react";
import { useState } from "react";
import { api } from "../../core/auth";
import { LOCALE } from "../../core/constants";
import { KitBlock, type KitCell, KitCombo, KitComboLegend, type KitComboSeries, KitFold, KitQuiet, KitSection, KitSegment, KitStats, KitLoading } from "../kit";
import { sizeText } from "../MessageParts";
import { QuantText } from "../QuantText";
import { useOnce } from "./useOnce";

// CF 额度按时段 (#215): 每个产品一段折叠; 存量类 (存储) 是顶上一排数字格, 累计类每项一张图:
// 线 (累计, 预计) 与额度线在左边主轴, 柱 (每段增量) 在右边次轴; 一页只放一份图例。与安卓 CfTimelineSection 同名同义
const PCT = 100;
const BYTES = "B";
const WARN_AT = 0.8;
const HOUR = 3_600_000;
const TICK_HOURS = 3;
const CHART_H = 200;
const BUCKET_TEXT: Record<CfBucket, string> = { "1h": "每小时", "30m": "每 30 分钟" };
const BARS = (b: CfBucket): KitComboSeries[] => [{ key: "inc", label: `${BUCKET_TEXT[b]}增量` }];
const LINES: KitComboSeries[] = [
  { key: "cum", label: "累计", color: "var(--chart-2)" },
  { key: "proj", label: "预计", color: "var(--chart-2)", dashed: true },
];
// 两列, 每列至少 28rem; 放不下两列就一列; 最后一张落单时占满一行, 不留空
const GRID = "grid gap-x-8 gap-y-6 grid-cols-[repeat(auto-fit,minmax(max(28rem,calc(50%_-_1rem)),1fr))] [&>*:last-child:nth-child(odd)]:col-span-full";

const hm = (ms: number) => new Date(ms).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hour12: false });
const num = (n: number) => n.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const amount = (v: number, unit: string) => (unit === BYTES ? sizeText(v) : `${num(v)} ${unit}`);
const pct = (v: number, limit?: number) => (limit ? `${((v / limit) * PCT).toFixed(1)}%` : "");

/** 一句话的推算 (满载口径: 今天最忙一桶的速度, #1504): 已超额 / 预计几点超额 / 预计全天占比; 存量类给当前占比。 */
export function projectionText(s: CfSeries): { text: string; danger: boolean } {
  if (s.unavailable) return { text: s.unavailable, danger: false };
  const total = s.total ?? 0;
  if (s.kind === "level")
    return { text: `当前 ${amount(total, s.unit)}${s.limit ? ` / ${amount(s.limit, s.unit)} (${pct(total, s.limit)})` : ""}`, danger: Boolean(s.limit && total / s.limit >= WARN_AT) };
  const p = s.projection;
  if (!p) return { text: amount(total, s.unit), danger: false };
  if (p.over && p.overAt) return { text: `已在 ${hm(p.overAt)} 超额`, danger: true };
  if (p.overAt) return { text: `按满载, 预计 ${hm(p.overAt)} 超额`, danger: true };
  if (p.ratio !== undefined) return { text: `按满载, 预计全天 ${Math.round(p.ratio * PCT)}%`, danger: p.ratio >= WARN_AT };
  return { text: `按满载, 预计全天 ${amount(p.endOfDay, s.unit)}`, danger: false };
}

/** 一张图的一句话 (#1736, 口径 #2041): 服务端给了结论行就先说 每次操作的归一量 (昨天同时段分母差不多才比) 与 超红线的时段, 再接满载推算; 红只看结论行有没有变差, 不再因满载超红线一直亮。 */
export function seriesText(s: CfSeries): { text: string; danger: boolean } {
  const p = projectionText(s);
  if (!s.quant?.length) return p;
  return { text: `${s.quant.map((q) => q.text).join("; ")} · ${p.text}`, danger: s.quant.some((q) => q.verdict === "bad") };
}

type Row = Record<string, string | number | null>;

function rowsOf(tl: CfTimeline, s: CfSeries): Row[] {
  return Array.from({ length: tl.count }, (_, i) => ({ t: tl.start + i * tl.bucketMs, inc: s.points?.[i] ?? null, cum: s.cumulative?.[i] ?? null, proj: s.projected?.[i] ?? null }));
}

/** X 轴每 3 小时一个刻度, 从重置 (第 0 格的起点) 标到下次重置 (最后一格的终点)。 */
const ticksOf = (tl: CfTimeline) => {
  const every = Math.max(1, Math.round((TICK_HOURS * HOUR) / tl.bucketMs));
  return Array.from({ length: Math.floor(tl.count / every) + 1 }, (_, i) => i * every);
};

/** 存量类 (存储): 当前值 / 额度 (占比), 拿不到时是灰的 "不可用"。 */
function levelCell(s: CfSeries): KitCell {
  if (s.unavailable) return { label: `${s.label} · ${s.unavailable}`, value: <span className="text-muted-foreground">不可用</span>, tone: "muted" };
  const used = s.total ?? 0;
  const ratio = s.limit ? used / s.limit : 0;
  return {
    label: s.limit ? `${s.label} · ${pct(used, s.limit)}` : s.label,
    value: `${amount(used, s.unit)}${s.limit ? ` / ${amount(s.limit, s.unit)}` : ""}`,
    tone: ratio >= 1 ? "danger" : ratio >= WARN_AT ? "warning" : "success",
  };
}

function SeriesChart({ tl, s, bucket }: { tl: CfTimeline; s: CfSeries; bucket: CfBucket }) {
  const p = seriesText(s);
  const fmt = (v: number) => (s.unit === BYTES ? sizeText(v) : formatCompact(v));
  const used = s.total ?? 0;
  // 头一行照旧 (用量 · 满载推算), 可比的每句各占一行换行显示全, 不再整段单行截断 (#1736 第二句曾被截成 "…")
  const head = s.unavailable ? projectionText(s).text : `${amount(used, s.unit)}${s.limit ? ` / ${amount(s.limit, s.unit)}, ${pct(used, s.limit)}` : ""} · ${projectionText(s).text}`;
  return (
    <KitSection title={s.label} summary={<QuantText lines={[head, ...(s.quant ?? []).map((q) => q.text)]} className={p.danger ? "text-destructive" : ""} />}>
      {s.unavailable ? (
        <div className="flex flex-col" style={{ height: CHART_H }}>
          <KitQuiet icon={<ChartColumn />}>{s.unavailable}</KitQuiet>
        </div>
      ) : (
        <KitCombo
          data={rowsOf(tl, s)}
          bars={BARS(bucket)}
          lines={LINES}
          limit={s.limit ? { value: s.limit, label: `额度 ${fmt(s.limit)}` } : undefined}
          ticks={ticksOf(tl)}
          xFormatter={(e) => hm(tl.start + e * tl.bucketMs)}
          barFormatter={fmt}
          lineFormatter={fmt}
          lineAxisLabel={`累计 (${s.unit})`}
          barAxisLabel={`${BUCKET_TEXT[bucket]}增量 (${s.unit})`}
          tipLabel={(r) => `${hm(Number(r.t))} - ${hm(Number(r.t) + tl.bucketMs)}`}
          tipValue={(k, v) => (k === "inc" ? `+${amount(v, s.unit)}` : `${amount(v, s.unit)}${s.limit ? ` (${pct(v, s.limit)})` : ""}`)}
          legend={false}
          height={CHART_H}
        />
      )}
    </KitSection>
  );
}

function summaryOf(list: CfSeries[]): string {
  const worse = list.flatMap((s) => (s.quant ?? []).filter((q) => q.verdict === "bad"))[0] ?? list.flatMap((s) => s.quant ?? [])[0];
  if (worse) return worse.text;
  const ranked = list.filter((s) => !s.unavailable && s.limit).map((s) => ({ s, r: s.kind === "sum" ? (s.projection?.ratio ?? 0) : (s.total ?? 0) / s.limit! }));
  const top = ranked.sort((a, b) => b.r - a.r)[0];
  if (!top) return list.find((s) => s.unavailable)?.unavailable ?? "";
  return `${top.s.label}: ${projectionText(top.s).text}`;
}

function ProductFold({ p, list, tl, bucket }: { p: CfProduct; list: CfSeries[]; tl: CfTimeline; bucket: CfBucket }) {
  const levels = list.filter((s) => s.kind === "level");
  const sums = list.filter((s) => s.kind !== "level");
  return (
    <KitFold title={CF_PRODUCT_LABEL[p]} summary={<QuantText lines={[summaryOf(list)]} />} defaultOpen={p === "do"}>
      <div className="flex flex-col gap-5 pb-2">
        {levels.length > 0 && <KitStats items={levels.map(levelCell)} />}
        {sums.length > 0 && (
          <div className={GRID}>
            {sums.map((s) => (
              <SeriesChart key={s.key} tl={tl} s={s} bucket={bucket} />
            ))}
          </div>
        )}
      </div>
    </KitFold>
  );
}

export function CfTimelinePanel() {
  const [bucket, setBucket] = useState<CfBucket>(CF_BUCKET_DEFAULT);
  const r = useOnce(`cf-tl-${bucket}`, () => api<CfUsage>(`${PATH_CF_USAGE}?${CF_BUCKET_QUERY}=${bucket}`));
  const tl = r.data?.timeline;
  const by = (p: CfProduct) => tl?.series.filter((s) => s.product === p) ?? [];
  return (
    <KitBlock
      title="按时段"
      icon={<ChartColumn />}
      hint={tl ? `统计日按 UTC, 下次重置 ${hm(tl.resetAt)} · 数据 ${hm(tl.at)}` : "今天各项额度随时间的变化"}
      action={
        <KitSegment label="粒度" value={bucket} onChange={setBucket} options={[{ value: "1h", label: "1 小时" }, { value: "30m", label: "30 分钟" }]} />
      }
    >
      {r.busy && <KitLoading height={160} />}
      {(r.error || r.data?.timelineError) && <KitQuiet icon={<ChartColumn />}>{r.error ?? r.data?.timelineError}</KitQuiet>}
      {tl && (
        <>
          <KitComboLegend bars={BARS(bucket)} lines={LINES} limit="额度" />
          {CF_PRODUCTS.map((p) => (
            <ProductFold key={p} p={p} list={by(p)} tl={tl} bucket={bucket} />
          ))}
        </>
      )}
    </KitBlock>
  );
}
