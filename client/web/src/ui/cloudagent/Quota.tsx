import { CLOUD_QUOTA_CRIT, CLOUD_QUOTA_WARN, cloudQuotaChip, cloudQuotaOf, type CloudAccountQuota, type CloudQuotaMeter } from "@hx-aioa/protocol";
import { Gauge } from "lucide-react";
import { Progress } from "@hx/ui/ui/progress";
import { PERCENT_MAX } from "./constants";
import { StatusPill } from "./Status";
import { short, when } from "./util";
import { KitError, KitLoading, KitQuiet } from "../kit";

const usedOf = (m: CloudQuotaMeter) => Math.min(PERCENT_MAX, Math.max(0, m.percent ?? (m.limit > 0 ? (m.used / m.limit) * PERCENT_MAX : 0)));
const toneOf = (left: number) => (left <= CLOUD_QUOTA_CRIT ? "destructive" : left <= CLOUD_QUOTA_WARN ? "warning" : "default");

/** 最近的重置时间 */
export function resetOf(raw?: CloudAccountQuota | null): number | undefined {
  const list = (cloudQuotaOf(raw)?.meters ?? []).map((m) => m.resetAt).filter((t): t is number => Boolean(t));
  return list.length ? Math.min(...list) : undefined;
}

export type QuotaBand = "healthy" | "watch" | "low" | "critical" | "unavailable";
// 与云端侧栏同一套分档: 剩余 80 / 60 / 20 / 5
const BANDS: Array<[number, QuotaBand]> = [
  [80, "healthy"],
  [60, "watch"],
  [20, "low"],
  [5, "critical"],
];
export const BAND_BAR: Record<QuotaBand, string> = {
  healthy: "bg-success",
  watch: "bg-warning/70",
  low: "bg-warning",
  critical: "bg-destructive",
  unavailable: "bg-muted-foreground/40",
};
const HOUR = 3_600_000;
const LONG_PERIOD_H = 48;
export type QuotaState = {
  remaining: number;
  used: number;
  band: QuotaBand;
  hint: string;
  lines: string[];
};

/** 侧栏要的: 最紧那项的剩余与分档, 多久后刷新 (短), 悬停时每项的用量与重置时间 */
export function quotaState(raw?: CloudAccountQuota | null, now = Date.now()): QuotaState | null {
  // 网关回的怪形状先整理 (p12), 不然 meters 不是数组时整页崩
  const q = cloudQuotaOf(raw);
  if (!q || q.error || !q.meters.length) return null;
  const left = (m: CloudQuotaMeter) => (m.resetAt && m.resetAt <= now ? PERCENT_MAX : PERCENT_MAX - usedOf(m));
  const binding = q.meters.reduce((a, b) => (left(b) < left(a) ? b : a));
  const remaining = Math.round(left(binding));
  const band = BANDS.find(([min]) => remaining >= min)?.[1] ?? "unavailable";
  let hint = "";
  if (binding.resetAt) {
    const h = (binding.resetAt - now) / HOUR;
    const d = new Date(binding.resetAt);
    hint = h <= 0 ? "即将刷新" : h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : h < LONG_PERIOD_H ? `${Math.round(h * 10) / 10}h` : `${d.getMonth() + 1}-${d.getDate()}`;
  }
  const lines = q.meters.map((m) => `${m.label} ${m.unit === "percent" ? `已用 ${Math.round(usedOf(m))}%` : `${short(m.used)} / ${short(m.limit)}`}${m.resetAt ? `, ${when(m.resetAt)} 重置` : ""}`);
  return { remaining, used: PERCENT_MAX - remaining, band, hint, lines };
}

// 侧栏与对话头上的小徽标: 剩余百分比, 低了变色; 算法与接入窗口同一条 (协议 cloudQuotaChip, #653), 还没取到与取不到时这里不画
const PILL_TONE = { success: "success", warning: "warning", danger: "destructive", muted: "muted" } as const;
export function QuotaBadge({ q }: { q?: CloudAccountQuota | null }) {
  const c = cloudQuotaChip(q);
  if (c.state !== "ok" && c.state !== "error") return null;
  return (
    <StatusPill tone={PILL_TONE[c.tone]} icon={Gauge} title={c.title ?? (resetOf(q) ? `${when(resetOf(q))} 重置` : undefined)}>
      {c.text}
    </StatusPill>
  );
}

function Meter({ m }: { m: CloudQuotaMeter }) {
  const used = usedOf(m);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate text-foreground">{m.label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{m.unit === "percent" ? `已用 ${Math.round(used)}%` : `${short(m.used)} / ${short(m.limit)} · 已用 ${Math.round(used)}%`}</span>
      </div>
      <Progress value={used} size="sm" tone={toneOf(PERCENT_MAX - used)} aria-label={m.label} />
      {m.resetAt ? <span className="text-[11px] text-muted-foreground">{when(m.resetAt)} 重置</span> : null}
    </div>
  );
}

export const TXT_QUOTA_MISSING = "额度暂时取不到";
export const TXT_QUOTA_ERROR = "云端查额度出错";
// 单个账号的套餐与额度; undefined 加载中, null 取不到 (why 是原因, 如超时), 三态按 states.md 用 Kit 件
export function AccountQuota({ q: raw, why, onRetry }: { q: CloudAccountQuota | null | undefined; why?: string; onRetry?: () => void }) {
  if (raw === undefined) return <KitLoading rows={1} />;
  const q = cloudQuotaOf(raw);
  if (q === null) return <KitError title={TXT_QUOTA_MISSING} reason={why} onRetry={onRetry} />;
  if (q.error) return <KitError title={TXT_QUOTA_ERROR} reason={q.error} onRetry={onRetry} />;
  if (!q.meters.length) return <KitQuiet>云端没有给出额度。</KitQuiet>;
  return (
    <div className="flex flex-col gap-3">
      {q.meters.map((m) => (
        <Meter key={`${m.id}.${m.label}`} m={m} />
      ))}
    </div>
  );
}
