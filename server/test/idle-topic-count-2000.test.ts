import assert from "node:assert/strict";
import { test } from "node:test";
import { listTopics } from "../src/topic/service";

// #2000: 定时对账 (cron halfHourly 无人干活对账) 只要进行中的议题, 不再每轮为 "已结 N 个" 数一遍本群议题; 列表接口照旧数
test("#2000 listTopics hidden=false 不数已结的; 默认照旧数", async () => {
  let counted = 0;
  const core = {
    chats: { topics: { warm: async () => {}, list: () => [], stats: () => new Map(), countOther: () => (counted++, 7) } },
    l2a: { aspects: () => [] },
    ctx: { store: { live: () => [] } },
    users: { get: () => null },
  } as never;
  assert.equal((await listTopics(core, "r1", "u", false)).hidden, 7);
  assert.equal(counted, 1);
  assert.equal((await listTopics(core, "r1", "u", false, undefined, false)).hidden, 0);
  assert.equal(counted, 1, "对账那条路不数");
  assert.equal((await listTopics(core, "r1", "u", true)).hidden, 0);
  assert.equal(counted, 1);
});
