import { HXOA_DISPATCH_LABEL, type BindingDispatch, type HxoaDispatchState, type LedgerRow } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { ago } from "../chat/agent-status";
import { KIT_BADGE, type KitTone } from "../kit";

// hxoa 派活上报的状态 (#2622, docs/api/ledger-report.md): 已发出 / 已连上 / 进度 3/6 · 步骤名 / 已回复 / 可能卡住 / 已重接 / PR #N / 已合入, 带多久前
const TONE: Record<HxoaDispatchState, KitTone> = { sent: "muted", connected: "primary", progress: "primary", replied: "success", stalled: "danger", reconnected: "warning", pr: "primary", merged: "success" };
const MUTED = "text-xs text-sem-text-muted";

function labelOf(d: BindingDispatch, prs: number[]): string {
  const base = HXOA_DISPATCH_LABEL[d.state];
  if (d.state === "progress" && d.step) return `${base} ${d.step.done}/${d.step.total}${d.step.title ? ` · ${d.step.title}` : ""}`;
  const pr = prs.at(-1);
  if (d.state === "pr" && pr) return `PR #${pr}`;
  return base;
}

/** 一行上 hxoa 侧的最新状态; 可能卡住标红并带原因, 已重接带原因。 */
export function LedgerDispatch({ r }: { r: LedgerRow }) {
  const d = r.dispatch;
  if (!d) return null;
  const tone = TONE[d.state];
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5" data-ledger-dispatch={d.state}>
      <Badge variant="outline" dot={KIT_BADGE[tone]} className={tone === "danger" ? "text-sem-danger" : undefined}>
        {labelOf(d, r.prs)}
      </Badge>
      {d.note && <span className={`truncate text-xs ${tone === "danger" ? "text-sem-danger" : "text-sem-text-muted"}`}>{d.note}</span>}
      <span className={`${MUTED} tabular-nums`}>{`hxoa · ${ago(d.at)}`}</span>
    </span>
  );
}
