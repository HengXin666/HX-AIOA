import { CF_BUCKET_DEFAULT, CF_BUCKET_QUERY, CF_PRODUCT_LABEL, CF_PRODUCTS, type CfBucket, type CfProduct, type CfSeries, type CfTimeline, type CfUsage, PATH_CF_USAGE } from "@hx-aioa/protocol";
import { formatCompact } from "@hx/ui/data";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { ChartColumn } from "lucide-react";
import { useState } from "react";
import { api } from "../../core/auth";
import { LOCALE } from "../../core/constants";
import { KitBlock, KitCombo, KitFold, KitQuiet, KitSection } from "../kit";
import { sizeText } from "../MessageParts";
import { useOnce } from "./useOnce";

// CF 额度按时段 (#215): 每个产品一段折叠, 每项一张 柱 (每段增量) + 线 (累计, 预计) + 额度线; 与安卓 CfTimelineSection 同名同义
const PCT = 100;
const BYTES = "B";
const WARN_AT = 0.8;
const BUCKET_TEXT: Record<CfBucket, string> = { "1h": "每小时", "30m": "每 30 分钟" };

const hm = (ms: number) => new Date(ms).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hour12: false });
const num = (n: number) => n.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const amount = (v: number, unit: string) => (unit === BYTES ? sizeText(v) : `${num(v)} ${unit}`);
const pct = (v: number, limit?: number) => (limit ? `${((v / limit) * PCT).toFixed(1)}%` : "");

/** 一句话的推算: 已超额 / 预计几点超额 / 预计全天占比; 存量类给当前占比。 */
export function projectionText(s: CfSeries): { text: string; danger: boolean } {
  if (s.unavailable) return { text: s.unavailable, danger: false };
  const total = s.total ?? 0;
  if (s.kind === "level")
    return { text: `当前 ${amount(total, s.unit)}${s.limit ? ` / ${amount(s.limit, s.unit)} (${pct(total, s.limit)})` : ""}`, danger: Boolean(s.limit && total / s.limit >= WARN_AT) };
  const p = s.projection;
  if (!p) return { text: amount(total, s.unit), danger: false };
  if (p.over && p.overAt) return { text: `已在 ${hm(p.overAt)} 超额`, danger: true };
  if (p.overAt) return { text: `按当前速度, 预计 ${hm(p.overAt)} 超额`, danger: true };
  if (p.ratio !== undefined) return { text: `按当前速度, 预计全天 ${Math.round(p.ratio * PCT)}%`, danger: p.ratio >= WARN_AT };
  return { text: `按当前速度, 预计全天 ${amount(p.endOfDay, s.unit)}`, danger: false };
}

type Row = Record<string, string | number | null>;

function rowsOf(tl: CfTimeline, s: CfSeries): Row[] {
  return Array.from({ length: tl.count }, (_, i) => ({
    i,
    t: tl.start + i * tl.bucketMs,
    inc: s.kind === "sum" ? (s.points?.[i] ?? null) : null,
    cum: (s.kind === "sum" ? s.cumulative?.[i] : s.points?.[i]) ?? null,
    proj: s.projected?.[i] ?? null,
  }));
}

function SeriesChart({ tl, s }: { tl: CfTimeline; s: CfSeries }) {
  const p = projectionText(s);
  const fmt = (v: number) => (s.unit === BYTES ? sizeText(v) : formatCompact(v));
  const sum = s.kind === "sum";
  const used = s.total ?? 0;
  return (
    <KitSection
      title={s.label}
      summary={
        <span className={p.danger ? "text-destructive" : undefined}>
          {s.unavailable || !sum ? p.text : `${amount(used, s.unit)}${s.limit ? ` / ${amount(s.limit, s.unit)}, ${pct(used, s.limit)}` : ""} · ${p.text}`}
        </span>
      }
    >
      {s.unavailable ? (
        <KitQuiet icon={<ChartColumn />}>{s.unavailable}</KitQuiet>
      ) : (
        <KitCombo
          data={rowsOf(tl, s)}
          x="i"
          bars={sum ? [{ key: "inc", label: "这一段" }] : []}
          lines={[{ key: "cum", label: sum ? "累计" : "存量", color: "var(--chart-2)" }, ...(sum ? [{ key: "proj", label: "预计", color: "var(--chart-2)", dashed: true }] : [])]}
          limit={s.limit ? { value: s.limit, label: `额度 ${fmt(s.limit)}` } : undefined}
          xFormatter={(i) => hm(tl.start + Number(i) * tl.bucketMs)}
          barFormatter={fmt}
          lineFormatter={fmt}
          tipLabel={(r) => `${hm(Number(r.t))} - ${hm(Number(r.t) + tl.bucketMs)}`}
          tipValue={(k, v) => (k === "inc" ? `+${amount(v, s.unit)}` : `${amount(v, s.unit)}${s.limit ? ` (${pct(v, s.limit)})` : ""}`)}
          height={200}
        />
      )}
    </KitSection>
  );
}

function summaryOf(list: CfSeries[]): string {
  const ranked = list.filter((s) => !s.unavailable && s.limit).map((s) => ({ s, r: s.kind === "sum" ? (s.projection?.ratio ?? 0) : (s.total ?? 0) / s.limit! }));
  const top = ranked.sort((a, b) => b.r - a.r)[0];
  if (!top) return list.find((s) => s.unavailable)?.unavailable ?? "";
  return `${top.s.label}: ${projectionText(top.s).text}`;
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
      hint={tl ? `${BUCKET_TEXT[bucket]}的增量与累计, 统计日按 UTC; 下次重置 ${hm(tl.resetAt)} (本地时间), 数据 ${hm(tl.at)}, 服务端缓存 5 分钟` : "今天各项额度随时间的变化"}
      action={
        <ToggleGroup type="single" size="sm" variant="outline" value={bucket} onValueChange={(v) => v && setBucket(v as CfBucket)}>
          <ToggleGroupItem value="1h">1 小时</ToggleGroupItem>
          <ToggleGroupItem value="30m">30 分钟</ToggleGroupItem>
        </ToggleGroup>
      }
    >
      {r.busy && <Skeleton className="h-40 w-full" />}
      {(r.error || r.data?.timelineError) && <KitQuiet icon={<ChartColumn />}>{r.error ?? r.data?.timelineError}</KitQuiet>}
      {tl &&
        CF_PRODUCTS.map((p) => (
          <KitFold key={p} title={CF_PRODUCT_LABEL[p]} summary={summaryOf(by(p))} defaultOpen={p === "do"}>
            <div className="grid gap-x-6 gap-y-5 pb-2 xl:grid-cols-2">
              {by(p).map((s) => (
                <SeriesChart key={s.key} tl={tl} s={s} />
              ))}
            </div>
          </KitFold>
        ))}
    </KitBlock>
  );
}
