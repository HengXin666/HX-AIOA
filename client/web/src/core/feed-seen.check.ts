import { FEED_SEEN_SAME_MS, seenNext } from "./feed-seen";

// 上次打开 (#732): 第一次 prev = 0; 隔一会儿再开, prev 是上次打开的时刻; 马上重进 (严格模式重挂) 不前进
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const T = 1_000_000;
same(seenNext(null, T), { prev: 0, at: T }, "第一次打开");
same(seenNext({ prev: 0, at: T }, T + FEED_SEEN_SAME_MS - 1), { prev: 0, at: T }, "马上重进算同一次");
same(seenNext({ prev: 0, at: T }, T + FEED_SEEN_SAME_MS), { prev: T, at: T + FEED_SEEN_SAME_MS }, "隔一会儿再开");
console.log("feed-seen.check: 通过");
