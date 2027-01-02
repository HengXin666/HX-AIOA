import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, POINT_TOPIC_THREADS, topicThreadsView, type ThreadList } from "@hx-aioa/protocol";

// #2507: 切点 ui.topic.threads 登记进协议切点表, core topicThreadsView 的文字与两端原来各写的一致 (安卓 TopicThreads.kt title / escTitle / escSub / summary)
const packet = { goal: "查清登录页白屏的根因", acceptance: [], done_so_far: "", decisions: [], open_questions: [], artifacts: [], constraints: [], grants: [] };

test("ui.topic.threads: 登记在切点表 (客户端), 线程一行与升级一行的文字, 空列表不画", () => {
  assert.equal((AOP_POINTS as Record<string, { run: string }>)[POINT_TOPIC_THREADS]?.run, "client");
  const list: ThreadList = {
    threads: [{ id: "t1", topic: 9, mode: "consult", from: "g1", to: "g2", state: "accepted", seq: 6, round: 3, hop: 1, packet, at: 0, last: 0, fromName: "助手", toName: "Hark" }],
    escalations: [{ id: 4, why: "hop", at: 5, room: "r", topic: 9, seq: 77, hop: 5, thread: "t1", shadow: true }],
  };
  const v = topicThreadsView(list);
  assert.equal(v.summary, "1 条线程 · 1 次升级");
  assert.deepEqual(v.rows, [{ id: "t1", title: "助手 → Hark · 会诊 · 已接受 · 第 3 轮", sub: "查清登录页白屏的根因", state: "accepted", accepts: [] }]);
  assert.deepEqual(v.escalations, [{ id: 4, title: "升级 · 接力超深 (影子期, 只记不拦)", sub: "#77 接力第 5 层 · 线程 t1", at: 5 }]);
  assert.equal(v.empty, false);
  assert.equal(topicThreadsView({ threads: [], escalations: [] }).empty, true);
});
