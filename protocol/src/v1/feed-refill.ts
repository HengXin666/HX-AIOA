// 刷到底补货 (#896): 信息流群有人把封面墙 (推荐与标签频道) 刷到底, 客户端发一次, 服务端按群限频后叫本群的定时巡群 Agent 补一批短讯
// 只记在服务端内存, 不落库; 文章频道到底不发 (不催 Agent 赶稿)
import { API_V1 } from "./constants";

export const PATH_FEED_REFILL = `${API_V1}/feed/refill`;
/** 每群两次补货至少隔 15 分钟。 */
export const FEED_REFILL_GAP_MS = 15 * 60_000;
/** 一次要补几条 (提示词里的 "10 条左右")。 */
export const FEED_REFILL_WANT = 10;
export const CODE_REFILL_TOO_SOON = "refill_too_soon";

export type FeedRefillInput = { channel: string };
/** sent: 当场送进对话的 Agent 数 (其余在下一轮 next 的 refill 里看到); next: 本群下次能再要的时刻 (毫秒)。 */
export type FeedRefillResult = { sent: number; waiting: number; next: number };
/** 定时巡群 next 回应里的补货要求: 上一轮之后有人刷到底。 */
export type FeedRefillAsk = { want: number; at: number };

export function parseFeedRefill(v: unknown): FeedRefillInput | string {
  const ch = typeof v === "object" && v !== null ? (v as { channel?: unknown }).channel : undefined;
  return typeof ch === "string" && ch.trim() && ch.length <= 200 ? { channel: ch.trim() } : '需要 {"channel": "<群>"}';
}
