import { FEED_REFILL_GAP_MS, PATH_FEED_REFILL, type FeedRefillResult } from "@hx-aioa/protocol";
import { api } from "./auth";

// 刷到底补货 (#896, 服务端切点 feed.refill.deliver): 推荐与标签频道刷到底且没有更早的了才发; 本机也按群 15 分钟只发一次, 不打扰服务端;
// 失败不提示 (补货是顺手的事, 用户不用知道), 界面也不写 "到底了"
const last = new Map<string, number>();

export function feedRefill(channel: string, now = Date.now()): void {
  if (now - (last.get(channel) ?? 0) < FEED_REFILL_GAP_MS) return;
  last.set(channel, now);
  void api<FeedRefillResult>(PATH_FEED_REFILL, { method: "POST", body: JSON.stringify({ channel }) }).catch(() => undefined);
}
