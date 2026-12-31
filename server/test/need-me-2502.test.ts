import assert from "node:assert/strict";
import { test } from "node:test";
import { needMeOfEvent, type Envelope, type OverviewItem } from "@hx-aioa/protocol";

// #2502: 两端都读服务端 /need-me, 所以它的事件口径要和两端原来本机算的一样
const T0 = 1_767_000_000_000;
const item = (id: string, over: Partial<Envelope>): OverviewItem => ({
  ev: { id, seq: 10, ts: T0, kind: "event", priority: "need_me", channel: "g1", source: { id: "s", name: "来源" }, data: { title: `事件 ${id}`, severity: "normal" }, ...over } as Envelope,
  count: 1,
  ids: [id],
});

test("需要我事件: 成员发的算, 推送源的 (数据道) 不算, 任务事件按任务算", () => {
  assert.equal(needMeOfEvent(item("e1", { by: "u_lin" }))?.id, "e:e1");
  assert.equal(needMeOfEvent(item("e2", {})), null, "推送源 need_me 走铃铛数据道");
  assert.equal(needMeOfEvent(item("e3", { kind: "task", by: "u_lin" } as Partial<Envelope>)), null);
});

test("需要我事件: 群里已读到的不算, 已读位置之后的仍算", () => {
  assert.equal(needMeOfEvent(item("e1", { by: "u_lin" }), 10), null);
  assert.equal(needMeOfEvent(item("e1", { by: "u_lin" }), 9)?.id, "e:e1");
  assert.equal(needMeOfEvent(item("e4", { by: "u_lin", seq: 0 }), 99)?.id, "e:e4", "没有序号的不按已读藏");
});
