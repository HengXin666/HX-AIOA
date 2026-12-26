import assert from "node:assert/strict";
import { test } from "node:test";
import { scopeDirty } from "../src/ctx/stream-hub";
import type { StreamSub } from "../src/ctx/stream";

// #1794: 令牌读得到的群变了, 副本只作废变了的群 (room + topics), 别的群的议题页与群尾巴留着
const TS = 1;
const sub = (rooms: string[] | null): StreamSub => ({ grant: {}, rd: rooms ? { guard: { only: new Set(rooms) } } : {}, filter: {} }) as never;
const keyed = { key: {}, uid: "u", rd: {}, filter: {} } as never as StreamSub;
const frames = (room: string) => [
  { t: "ctx_relay_dirty", what: "room", room, ts: TS },
  { t: "ctx_relay_dirty", what: "topics", room, ts: TS },
];

test("#1794 读得到的群没变不推", () => {
  assert.deepEqual(scopeDirty(sub(["a", "b"]), sub(["b", "a"]), TS), []);
  assert.deepEqual(scopeDirty(keyed, keyed, TS), []);
});

test("#1794 多了或少了群只推那几个群", () => {
  assert.deepEqual(scopeDirty(sub(["a", "b"]), sub(["a", "b", "c"]), TS), frames("c"));
  assert.deepEqual(scopeDirty(sub(["a", "b", "c"]), sub(["a"]), TS), [...frames("b"), ...frames("c")]);
  assert.deepEqual(scopeDirty(sub(["a", "b"]), sub(["a", "c"]), TS), [...frames("b"), ...frames("c")]);
});

test("#1794 读不出群集合或变得太多照旧整份作废", () => {
  const scope = [{ t: "ctx_relay_dirty", what: "scope", ts: TS }];
  assert.deepEqual(scopeDirty(sub(["a"]), sub(null), TS), scope);
  assert.deepEqual(scopeDirty(sub(null), sub(["a"]), TS), scope);
  const many = Array.from({ length: 21 }, (_, i) => `r${i}`);
  assert.deepEqual(scopeDirty(sub([]), sub(many), TS), scope);
  assert.equal(scopeDirty(sub([]), sub(many.slice(0, 20)), TS).length, 40);
});

// 第四片: 议题范围令牌读得到的议题变了 (议题删了, 切点改了范围, 收进来的条数变了), 推它那个群的 room 与 topics
const reached = (topics: [number, number][], stream = false, rooms = ["a"]): StreamSub =>
  ({ grant: { scope: { kind: "room", channel: "a", topic: topics[0]?.[0] } }, rd: { guard: { only: new Set(rooms) }, reach: { topics: new Map(topics.map(([id, n]) => [id, new Set(Array.from({ length: n }, (_, i) => i))])), stream } }, filter: {} }) as never;

test("#1794 第四片 议题范围没变不推, 变了推它的群", () => {
  assert.deepEqual(scopeDirty(reached([[7, 2]]), reached([[7, 2]]), TS), []);
  assert.deepEqual(scopeDirty(reached([[7, 2]]), reached([]), TS), frames("a"));
  assert.deepEqual(scopeDirty(reached([[7, 2]]), reached([[7, 2], [9, 0]]), TS), frames("a"));
  assert.deepEqual(scopeDirty(reached([[7, 2]]), reached([[7, 3]]), TS), frames("a"));
  assert.deepEqual(scopeDirty(reached([[7, 2]]), reached([[7, 2]], true), TS), frames("a"));
  // 群也变了: 同一个群只推一次
  assert.deepEqual(scopeDirty(reached([[7, 2]], false, ["a", "b"]), reached([], false, ["a"]), TS), [...frames("a"), ...frames("b")]);
});
