// 额度 / 速率限制 (同 t3code ComposerUsageLimits 与 UsageLimitRecoveryBanner)
// 来源按可信度: Agent 自己报的 (Claude Code: usage_update._meta["_claude/rateLimit"], 错误 data.rateLimit), 没有就用本机 magpie 的 quotas;
// 都没有就不显示, 不编数字。Codex ACP 适配器只把额度留在自己的 /status 文本里, 不发结构化数据
import type { AgUsageQuota } from "@hx-aioa/protocol";
import { brandOf, type ClientLike } from "./brands";

// used: 已用百分比 0-100; resetsAt: 毫秒时间戳; out: 已用完被拒; warn: Agent 提示快用完
export type LimitWin = { id: string; label: string; used?: number; resetsAt?: number; out?: boolean; warn?: boolean };
export type Limits = { source: "agent" | "magpie"; name: string; plan?: string; windows: LimitWin[] };

const CLAUDE_META = "_claude/rateLimit";
// Claude Code 的窗口类型 (SDKRateLimitInfo.rateLimitType), 顺序即显示顺序
const CLAUDE_WIN: Record<string, string> = {
  five_hour: "5 小时",
  seven_day: "每周",
  seven_day_opus: "每周 · Opus",
  seven_day_sonnet: "每周 · Sonnet",
  seven_day_overage_included: "每周 · 超额",
  overage: "超额",
};
const ORDER = Object.keys(CLAUDE_WIN);
const PCT = 100;
// 余量低于这个百分比时标签变成警示色
export const LIMIT_WARN_LEFT = 20;
// 到了恢复时间再等一会儿才自动重试 (Agent 那边的时钟可能稍晚)
export const AUTO_RETRY_GRACE_MS = 5_000;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const clamp = (n: number) => Math.min(PCT, Math.max(0, n));
// Claude 的时间是秒级时间戳
const secToMs = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v * 1000 : undefined);

/** usage_update 的 _meta 里 Claude Code 报的一个窗口; utilization 是 0-1 (t3code claudeRateLimitEventToUpdate 同) */
export function claudeRateLimit(meta: unknown): LimitWin | null {
  const r = obj(obj(meta)[CLAUDE_META]);
  const type = typeof r.rateLimitType === "string" ? r.rateLimitType : "";
  if (!type) return null;
  const used = typeof r.utilization === "number" && Number.isFinite(r.utilization) ? clamp(r.utilization * PCT) : undefined;
  const out = r.status === "rejected";
  const warn = r.status === "allowed_warning";
  if (used === undefined && !out) return null;
  const resetsAt = secToMs(r.resetsAt);
  return { id: type, label: CLAUDE_WIN[type] ?? type, ...(used !== undefined ? { used } : {}), ...(resetsAt ? { resetsAt } : {}), ...(out ? { out } : {}), ...(warn ? { warn } : {}) };
}

/** 同一窗口用新的一份替换, 其余保留, 按固定顺序排 */
export function mergeWin(list: LimitWin[] | undefined, w: LimitWin): LimitWin[] {
  const next = [...(list ?? []).filter((x) => x.id !== w.id), w];
  const rank = (x: LimitWin) => (ORDER.includes(x.id) ? ORDER.indexOf(x.id) : ORDER.length);
  return next.sort((a, b) => rank(a) - rank(b));
}

/** 回合失败的错误 data (Claude Code: { errorKind: "rate_limit", rateLimit }) 里的恢复时间 */
export function errorResetAt(data: unknown): number | undefined {
  const d = obj(data);
  return d.errorKind === "rate_limit" ? secToMs(obj(d.rateLimit).resetsAt) : undefined;
}

/** magpie 的哪一份额度属于这个会话: 品牌相同 (claude / codex ...), 或模型 id 的商家前缀相同 ("numes-ai/..."); 认不出不硬配 */
export function magpieFor(quotas: AgUsageQuota[] | undefined, client: ClientLike | undefined, model?: string): AgUsageQuota | undefined {
  const brand = brandOf(client);
  const vendor = model?.includes("/") ? model.slice(0, model.indexOf("/")).toLowerCase() : "";
  return (quotas ?? []).find((q) => q.windows.length > 0 && ((brand && brandOf(q.provider) === brand) || (vendor && q.provider.toLowerCase() === vendor)));
}

const magpieWins = (q: AgUsageQuota): LimitWin[] =>
  q.windows.map((w) => {
    const at = w.resetsAt ? Date.parse(w.resetsAt) : NaN;
    return { id: w.name, label: w.name, used: clamp(w.used), ...(Number.isFinite(at) ? { resetsAt: at } : {}), ...(w.used >= PCT ? { out: true } : {}) };
  });

/** 输入框旁显示哪份额度: Agent 报的优先, 其次 magpie; 都没有返回 null */
export function pickLimits(agent: LimitWin[] | undefined, agentName: string, magpie: AgUsageQuota | undefined): Limits | null {
  if (agent?.length) return { source: "agent", name: agentName, windows: agent };
  if (magpie) return { source: "magpie", name: magpie.name, plan: magpie.plan, windows: magpieWins(magpie) };
  return null;
}

export const leftOf = (w: LimitWin): number | undefined => (w.out ? 0 : w.used === undefined ? undefined : Math.round(PCT - w.used));

/** 最紧的窗口: 用完的优先, 再按已用最多 */
export function tightest(l: Limits): LimitWin | undefined {
  return [...l.windows].sort((a, b) => Number(Boolean(b.out)) - Number(Boolean(a.out)) || (b.used ?? -1) - (a.used ?? -1))[0];
}

export type LimitTone = "out" | "low" | "ok";
export function toneOf(w: LimitWin | undefined): LimitTone {
  if (!w) return "ok";
  const left = leftOf(w);
  if (w.out || left === 0) return "out";
  return w.warn || (left !== undefined && left < LIMIT_WARN_LEFT) ? "low" : "ok";
}

/** 标签文字: "5 小时 剩 18%", 用完时 "5 小时 已用完" */
export function chipText(w: LimitWin): string {
  const left = leftOf(w);
  if (left === 0) return `${w.label} 已用完`;
  return left === undefined ? w.label : `${w.label} 剩 ${left}%`;
}

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const pad = (n: number) => String(n).padStart(2, "0");

/** 倒计时 "2:05:09" / "4:59"; 超过一天 "1 天 3 小时" */
export function countdown(ms: number): string {
  const t = Math.max(0, Math.ceil(ms / SEC) * SEC);
  if (t >= DAY) return `${Math.floor(t / DAY)} 天 ${Math.floor((t % DAY) / HOUR)} 小时`;
  const h = Math.floor(t / HOUR);
  const m = Math.floor((t % HOUR) / MIN);
  const s = Math.floor((t % MIN) / SEC);
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** 窗口的重置说明 (同 t3code UsageLimits "Resets in"): "2 小时后重置" */
export function resetIn(at: number | undefined, now = Date.now()): string {
  if (at === undefined) return "";
  const ms = at - now;
  if (ms <= 0) return "已到重置时间";
  const h = ms / HOUR;
  return h >= 24 ? `${Math.round(h / 24)} 天后重置` : h >= 1 ? `${Math.round(h)} 小时后重置` : `${Math.max(1, Math.round(ms / MIN))} 分钟后重置`;
}

// 恢复横幅的状态: armed = 到点自动重试 (可取消); due = 该自动重试了
export type Recovery = { left?: number; passed: boolean; due: boolean; line: string };
export function recovery(resetAt: number | undefined, armed: boolean, now = Date.now()): Recovery {
  if (resetAt === undefined) return { passed: false, due: false, line: "不知道什么时候恢复, 稍后手动重试" };
  const left = resetAt - now;
  if (left > 0) return { left, passed: false, due: false, line: armed ? `${countdown(left)} 后自动重试上一条` : `${countdown(left)} 后恢复, 已取消自动重试` };
  return { left: 0, passed: true, due: armed && now >= resetAt + AUTO_RETRY_GRACE_MS, line: armed ? "额度已恢复, 正在重试上一条" : "额度应该已经恢复, 可以重试" };
}
