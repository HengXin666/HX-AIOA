import assert from "node:assert/strict";
import { FEED_SEEN_SAME_MS, seenNext } from "./feed-seen";

// 上次打开 (#732): 第一次 prev = 0; 隔一会儿再开, prev 是上次打开的时刻; 马上重进 (严格模式重挂) 不前进
const T = 1_000_000;
assert.deepEqual(seenNext(null, T), { prev: 0, at: T });
assert.deepEqual(seenNext({ prev: 0, at: T }, T + FEED_SEEN_SAME_MS - 1), { prev: 0, at: T });
assert.deepEqual(seenNext({ prev: 0, at: T }, T + FEED_SEEN_SAME_MS), { prev: T, at: T + FEED_SEEN_SAME_MS });
console.log("feed-seen ok");
