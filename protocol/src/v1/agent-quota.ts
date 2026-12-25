import { cloudQuotaLeft, type CloudAccountQuota } from "./plugin-cloud-agent-account";
import { PICK_LEFT_MIN } from "./agent-pick";
import type { CloudQuotaMeter } from "./plugin-cloud-agent";

// 云 Agent 额度预警与同组切换 (#894, #877 第 2 期): 切点 agent.quota.low / agent.quota.switch 的 core 文案与默认值, 服务端 ctx/quota-watch.ts 调

// 预警线: 用掉的百分比到了它 (剩 ≤10%) 群里说一次; 回到线下再越线才再说
export const QUOTA_LOW_PERCENT = 90;
export const QUOTA_OUT_PERCENT = 100;
export const POINT_QUOTA_LOW = "agent.quota.low";
export const POINT_QUOTA_SWITCH = "agent.quota.switch";
// 卡点那一句最多这么多字 (系统行只画一行)
export const QUOTA_TASK_MAX = 60;
export const QUOTA_TASK_NONE = "没有在跑的活";

// 用掉百分比最高的一项 (最接近用完的); 读不出时为 undefined
export type QuotaReading = { meter: CloudQuotaMeter; percent: number };
export function quotaReading(q: CloudAccountQuota | null | undefined): QuotaReading | undefined {
  const left = cloudQuotaLeft(q);
  if (left === undefined || !q) return undefined;
  const pct = (m: CloudQuotaMeter) => m.percent ?? (m.limit > 0 ? (m.used / m.limit) * 100 : 0);
  const meter = [...q.meters].sort((a, b) => pct(b) - pct(a))[0]!;
  return { meter, percent: 100 - left };
}

// 回合失败的原因像额度用完: 切点 agent.quota.switch 的 core 只对这类失败切换
const QUOTA_ERROR_RE = /额度|配额|余额不足|quota|insufficient|credit|usage limit|limit reached|exhausted/i;
export const quotaErrorLike = (err: string): boolean => QUOTA_ERROR_RE.test(err);
// 上游说额度用完 (402) 或限流 (429) (#1158): 服务端原样带回状态码, 调度方认成无额度立刻换人, 不原样重试
export const QUOTA_STATUSES: readonly number[] = [402, 429];

/** 卡点: 取一行, 去空白, 截到 QUOTA_TASK_MAX。 */
export const quotaTaskLine = (text: string): string => {
  const line = text.trim().split("\n").find((l) => l.trim())?.trim() ?? "";
  return line.length > QUOTA_TASK_MAX ? `${line.slice(0, QUOTA_TASK_MAX)}…` : line || QUOTA_TASK_NONE;
};

export const quotaLowText = (name: string, meter: string, percent: number): string => `${name} 的${meter}已用 ${Math.round(percent)}%, 快用完了`;
export const quotaSwitchText = (from: string, to: string): string => `${from} 额度用完, 已切给 ${to}, 交接包已带上`;
// 卡住的那条转给接手的时附的事实标注 (桥接只传信息, 不写指示)
export const quotaHandedNote = (from: string): string => `(这句话原本 @ 的是 ${from}, ${from} 额度用完后转给了你)`;
export const quotaStuckText = (from: string, task: string): string => `${from} 额度用完, 同组没有备用, 卡在: ${task}; 交接包已保存`;

// 为什么要切: 额度读数到了 100%, 或一回合失败 (error 是上游原话)
export type QuotaCause = { kind: "reading"; percent: number } | { kind: "error"; error: string };
// 候选: 同组 (CtxAgentGroup 一致) 同群的别的 Agent 与它剩的百分比, 读不出的不算
export type QuotaCandidate = { id: string; name: string; left: number };
/** agent.quota.switch 的 core 选人: 剩得最多的 (>0), 一样多取靠前的。 */
export const quotaPick = (list: readonly QuotaCandidate[]): QuotaCandidate | undefined =>
  list.filter((c) => c.left >= PICK_LEFT_MIN).reduce<QuotaCandidate | undefined>((best, c) => (!best || c.left > best.left ? c : best), undefined);
