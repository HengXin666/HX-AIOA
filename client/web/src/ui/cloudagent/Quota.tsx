import type { CloudQuotaMeter, CloudQuotaReport } from "@hx-aioa/protocol";
import { Progress } from "@hx/ui/ui/progress";
import { short, when } from "./util";

const WARN = 70;
const CRIT = 90;
const PERCENT_MAX = 100;

const percentOf = (m: CloudQuotaMeter) => m.percent ?? (m.limit > 0 ? (m.used / m.limit) * PERCENT_MAX : 0);
const toneOf = (p: number) => (p >= CRIT ? "destructive" : p >= WARN ? "warning" : "default");

function Meter({ m }: { m: CloudQuotaMeter }) {
  const p = Math.min(PERCENT_MAX, Math.max(0, percentOf(m)));
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate text-foreground">{m.label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {m.unit === "percent" ? `${Math.round(p)}%` : `${short(m.used)} / ${short(m.limit)} · ${Math.round(p)}%`}
        </span>
      </div>
      <Progress value={p} size="sm" tone={toneOf(p)} aria-label={m.label} />
      {m.resetAt ? <span className="text-[11px] text-muted-foreground">{when(m.resetAt)} 重置</span> : null}
    </div>
  );
}

// 额度总览: 每个账号一组额度条; 单个账号失败只显示它的原因
export function Quota({ report }: { report: CloudQuotaReport | null | undefined }) {
  if (report === undefined) return <p className="text-xs text-muted-foreground">加载中</p>;
  if (report === null) return <p className="text-xs text-muted-foreground">额度暂时取不到</p>;
  if (!report.accounts.length) return <p className="text-xs text-muted-foreground">远端没有给出额度</p>;
  return (
    <div className="flex flex-col gap-3">
      {report.accounts.map((a, i) => (
        <div key={a.accountId || i} className="flex flex-col gap-2">
          <span className="truncate text-xs font-medium text-muted-foreground">{a.name || a.accountId || "账号"}</span>
          {a.error ? <span className="text-xs text-destructive">{a.error}</span> : a.meters.map((m) => <Meter key={m.id} m={m} />)}
        </div>
      ))}
    </div>
  );
}
