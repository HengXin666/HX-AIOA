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
