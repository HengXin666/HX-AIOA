import type { AgUsageQuota, AgUsageQuotas } from "@hx-aioa/protocol";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Progress } from "@hx/ui/ui/progress";
import { Gauge, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { CAT_MODEL } from "../../../agentgui/constants";
import type { HostConn } from "../../../agentgui/conn";
import { chipText, leftOf, magpieFor, pickLimits, recovery, resetIn, tightest, toneOf, type LimitTone, type Limits } from "../../../agentgui/limits";
import type { View } from "../../../agentgui/reduce";
import { resetText, type TurnError } from "../../../agentgui/turn";
import type { SessionInfo } from "../../../agentgui/types";
import { useGui } from "./ctx";

// 额度 (t3code ComposerUsageLimits + UsageLimitRecoveryBanner): 输入框旁一个小标签点开看各窗口; 用完时输入框上方单独一条横幅, 倒计时到点自动重试
const QUOTA_TTL_MS = 60_000;
const QUOTA_POLL_MS = 5 * 60_000;
const TICK_MS = 1000;
const TONE_TEXT: Record<LimitTone, string> = { out: "text-destructive", low: "text-warning", ok: "text-muted-foreground" };
const TONE_BAR: Record<LimitTone, "destructive" | "warning" | "default"> = { out: "destructive", low: "warning", ok: "default" };

// magpie 余量: 各会话共用一份, 一分钟内不重复问探针; 探针不认这个方法 (旧版本) 或没有 magpie 时为空
const cache = new Map<HostConn, { at: number; quotas: AgUsageQuota[]; wait?: Promise<void> }>();
function loadQuotas(conn: HostConn, force = false): Promise<void> {
  const c = cache.get(conn);
  if (c?.wait) return c.wait;
  if (c && !force && Date.now() - c.at < QUOTA_TTL_MS) return Promise.resolve();
  const wait = conn
    .hx<AgUsageQuotas>("usage/quotas", {})
    .then((r) => void cache.set(conn, { at: Date.now(), quotas: r.source ? r.quotas : [] }))
    .catch(() => void cache.set(conn, { at: Date.now(), quotas: [] }));
  cache.set(conn, { at: c?.at ?? 0, quotas: c?.quotas ?? [], wait });
  return wait;
}

function useQuotas(conn: HostConn, ready: boolean): AgUsageQuota[] {
  const [quotas, setQuotas] = useState(() => cache.get(conn)?.quotas ?? []);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const pull = (force?: boolean) => void loadQuotas(conn, force).then(() => live && setQuotas(cache.get(conn)?.quotas ?? []));
    pull();
    const t = setInterval(() => pull(true), QUOTA_POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [conn, ready]);
  return quotas;
}

/** 这个会话的额度: Agent 报的 (view.limits) 优先, 其次 magpie 里同品牌 / 同模型商家的那份; 都没有为 null */
export function useLimits(view: View, info: SessionInfo | undefined, ready: boolean): Limits | null {
  const { conn } = useGui();
  const quotas = useQuotas(conn, ready);
  const opt = view.config.find((c) => c.category === CAT_MODEL)?.currentValue;
  const model = typeof opt === "string" ? opt : view.models?.currentModelId;
  return pickLimits(view.limits, info?.agent || "Agent", magpieFor(quotas, info, model));
}

/** 输入框下方一行里的额度标签 (只做电脑宽度) */
export function LimitsChip({ limits }: { limits: Limits }) {
  const top = tightest(limits);
  if (!top) return null;
  const tone = toneOf(top);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="xs" variant="ghost" className={`h-7 shrink-0 gap-1 rounded-full px-2 text-[13px] font-normal ${TONE_TEXT[tone]}`} title="额度与速率限制" data-testid="limits-chip">
          <Gauge className="size-3.5" />
          <span className="tabular-nums">{chipText(top)}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3" data-testid="limits-pop">
        <div className="flex items-baseline justify-between gap-2 text-sm font-medium">
          <span className="truncate">额度 · {limits.name}</span>
          {limits.plan && <span className="truncate text-xs font-normal text-muted-foreground">{limits.plan}</span>}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">{limits.source === "agent" ? "Agent 随每轮回报" : "来自本机 magpie, 每 5 分钟更新"}</div>
        <div className="mt-3 flex flex-col gap-3">
          {limits.windows.map((w) => {
            const left = leftOf(w);
            const t = toneOf(w);
            return (
              <div key={w.id} className="text-xs">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-foreground">{w.label}</span>
                  <span className={`tabular-nums ${t === "ok" ? "text-foreground" : TONE_TEXT[t]}`}>{left === undefined ? (w.out ? "已用完" : "-") : `剩 ${left}%`}</span>
                </div>
                {left !== undefined && <Progress value={left} size="sm" tone={TONE_BAR[t]} className="mt-1" aria-label={`${w.label} 剩余`} />}
                {w.resetsAt && <div className="mt-1 text-muted-foreground">{resetIn(w.resetsAt)}</div>}
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// 取消过自动重试 / 已经自动重试过的 (会话 + 恢复时间), 切走再回来不重复
const cancelled = new Set<string>();
const fired = new Set<string>();

function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

type BannerProps = { sid: string; failed: TurnError; canRetry: boolean; onRetry: () => void };

/** 额度用完的横幅 (t3code UsageLimitRecoveryBanner): 倒计时, 到点自动重试上一条, 可取消 / 恢复, 也可现在重试 */
export function LimitBanner({ sid, failed, canRetry, onRetry }: BannerProps) {
  const k = `${sid}:${failed.resetAt ?? ""}`;
  const [, bump] = useState(0);
  const armed = failed.resetAt !== undefined && !cancelled.has(k) && !fired.has(k);
  const now = useNow(failed.resetAt !== undefined);
  const r = recovery(failed.resetAt, armed, now);
  useEffect(() => {
    if (!r.due || !canRetry || fired.has(k)) return;
    fired.add(k);
    onRetry();
  }, [r.due, canRetry, k]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = () => {
    if (cancelled.has(k)) cancelled.delete(k);
    else cancelled.add(k);
    bump((n) => n + 1);
  };
  return (
    <Alert variant="warning" className="mb-1.5" data-testid="limit-banner">
      <Gauge />
      <AlertTitle>额度已用完, 这一轮没有完成</AlertTitle>
      <AlertDescription className="break-words">
        <span className="block font-medium tabular-nums text-foreground" data-testid="limit-countdown">
          {r.line}
        </span>
        {failed.resetAt && !r.passed && <span className="block text-xs">{resetText(failed.resetAt, now)}</span>}
        <span className="mt-0.5 block text-xs opacity-70">
          {failed.msg}
          {failed.code && <span className="ml-1 font-mono">({failed.code})</span>}
        </span>
      </AlertDescription>
      <AlertAction className="flex gap-1.5">
        {failed.resetAt !== undefined && !r.passed && (
          <Button size="sm" variant="ghost" onClick={toggle} data-testid="limit-auto">
            {armed ? "取消自动重试" : "到点自动重试"}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onRetry} disabled={!canRetry}>
          <RotateCcw />
          现在重试
        </Button>
      </AlertAction>
    </Alert>
  );
}
