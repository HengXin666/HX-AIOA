// 信息流 "上次打开" (#732 首屏): 每个群存 { prev, at }, 打开时 at 前进到现在, 首屏用 prev 算 "之后新增 N 条"; 同安卓 FeedSeen
// 短时间内再进 (React 严格模式重挂, 切走马上回来) 算同一次打开, 不把 "上次" 推到现在
export const FEED_SEEN_PREFIX = "aioa.feed.seen.";
export const FEED_SEEN_SAME_MS = 5_000;
export type FeedSeen = { prev: number; at: number };

/** 这次打开后存什么: 离上次打开不到 FEED_SEEN_SAME_MS 算同一次, 否则 prev 换成上次打开的时刻; 第一次打开 prev = 0。 */
export function seenNext(stored: FeedSeen | null, now: number): FeedSeen {
  if (!stored) return { prev: 0, at: now };
  return now - stored.at < FEED_SEEN_SAME_MS ? stored : { prev: stored.at, at: now };
}

function read(key: string): FeedSeen | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null") as FeedSeen | null;
    return v && typeof v.prev === "number" && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}

/** 打开一个群: 记下这次, 返回上次打开的时刻 (0 = 第一次)。 */
export function feedSeenTake(group: string, now = Date.now()): number {
  const key = FEED_SEEN_PREFIX + group;
  const next = seenNext(read(key), now);
  localStorage.setItem(key, JSON.stringify(next));
  return next.prev;
}
