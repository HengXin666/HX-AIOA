import assert from "node:assert/strict";
import { test } from "node:test";
import { applyBindingEvent, issueOfBranchTail, prOfCommitTitle } from "@hx-aioa/protocol";
import { BindingStore, bindingSchema, type PrFact } from "../src/topic/binding-store";
import { memSql } from "./sql";

// #2169 原话绑定: 派活 -> 认出 issue -> PR 打开 (只有分支名 -iN, 没写 Closes) -> 合入, 议题下读到一行
const ROOM = "100008";
const SEQ = 23946;
const TOPIC = 23915;
const ISSUE = 2169;
const AGENT = "Hark";
const PR = 2200;
const BRANCH = `hxoa/3-06d634-edcfcc40-i${ISSUE}`;
const pr = (action: PrFact["action"], at: number): PrFact => ({ action, number: PR, url: `https://github.com/o/r/pull/${PR}`, body: "实装原话绑定", branch: BRANCH, at });

function fresh(): { store: BindingStore; sql: SqlStorage } {
  const sql = memSql();
  bindingSchema(sql);
  return { store: new BindingStore(sql), sql };
}

function run(store: BindingStore): void {
  store.apply(ROOM, SEQ, { kind: "dispatch", agent: AGENT, topic: TOPIC, at: 1 });
  store.apply(ROOM, SEQ, { kind: "issue", issue: ISSUE, at: 2 });
  store.applyPr(pr("opened", 3));
  store.applyPr(pr("merged", 4));
}

test("派活 -> issue -> PR 打开 (分支 -iN) -> 合入: 议题下一行, stage=merged", () => {
  const { store } = fresh();
  run(store);
  const list = store.ofTopic(TOPIC);
  assert.equal(list.length, 1);
  const b = list[0]!;
  assert.deepEqual({ room: b.room, seq: b.seq, topic: b.topic, issues: b.issues, prs: b.prs, agents: b.agents, stage: b.stage }, { room: ROOM, seq: SEQ, topic: TOPIC, issues: [ISSUE], prs: [PR], agents: [AGENT], stage: "merged" });
  assert.equal(b.evidence.length, 1);
});

test("合入重放两次不变, 不写库; 合入后再来打开不倒退", () => {
  const { store, sql } = fresh();
  run(store);
  const before = JSON.stringify(store.ofTopic(TOPIC));
  const exec = sql.exec.bind(sql);
  let writes = 0;
  sql.exec = ((q: string, ...a: unknown[]) => {
    const r = exec(q, ...(a as never[]));
    writes += r.rowsWritten;
    return r;
  }) as typeof sql.exec;
  store.applyPr(pr("merged", 5));
  store.applyPr(pr("merged", 6));
  store.applyPr(pr("opened", 7));
  assert.equal(writes, 0);
  assert.equal(JSON.stringify(store.ofTopic(TOPIC)), before);
  assert.equal(store.get(ROOM, SEQ)?.stage, "merged");
});

test("进度卡开工按 issue 推进到 started, 只认同群; 没合就关的 PR 不推进", () => {
  const { store } = fresh();
  store.apply(ROOM, SEQ, { kind: "dispatch", agent: AGENT, issue: ISSUE, at: 1 });
  assert.equal(store.applyIssue(ISSUE, { kind: "start", at: 2 }, "other").length, 0);
  store.applyIssue(ISSUE, { kind: "start", at: 2 }, ROOM);
  assert.equal(store.get(ROOM, SEQ)?.stage, "started");
  assert.deepEqual(store.applyPr(pr("closed", 3)), []);
  assert.equal(store.get(ROOM, SEQ)?.stage, "started");
});

test("reducer: 阶段只前进, 议题先到先得, 没变时返回同一个对象", () => {
  const key = { room: ROOM, seq: SEQ };
  const a = applyBindingEvent(undefined, key, { kind: "collect", topic: TOPIC, at: 1 });
  assert.equal(applyBindingEvent(a, key, { kind: "verify", ref: "单测过", at: 2 }), a, "部署之前的 verify 不算实测");
  const d = applyBindingEvent(a, key, { kind: "deploy", ref: "run/1", at: 2 });
  const b = applyBindingEvent(d, key, { kind: "verify", ref: "实测通过", at: 2 });
  assert.equal(b.stage, "verified");
  const c = applyBindingEvent(b, key, { kind: "dispatch", agent: AGENT, topic: 1, at: 3 });
  assert.equal(c.topic, TOPIC);
  assert.equal(c.stage, "verified");
  assert.equal(applyBindingEvent(c, key, { kind: "dispatch", agent: AGENT, at: 4 }), c);
  assert.equal(issueOfBranchTail(BRANCH), ISSUE);
  assert.equal(issueOfBranchTail("hxoa/3-06d634-edcfcc40"), null);
});

test("部署钩子 (#2169 第 4 步): 提交标题 (#PR) 连回跟这个 PR 的原话, deployed + 部署证据; 重放 0 写; 之后的实测才到 verified; 清空群连 PR 反查一起删", () => {
  const { store, sql } = fresh();
  run(store);
  assert.deepEqual(store.applyDeploy({ title: "feat: 别的 (#9)", url: "run/0", at: 5 }), []);
  assert.deepEqual(store.applyDeploy({ title: "feat: 没有号", url: "run/0", at: 5 }), []);
  const [b] = store.applyDeploy({ title: `feat(topic): 原话绑定 (#${PR})\n\n* 正文 (#1)`, url: "run/1", at: 5 });
  assert.equal(b?.stage, "deployed");
  assert.deepEqual(b?.evidence.map((e) => [e.kind, e.ref]), [["pr", `https://github.com/o/r/pull/${PR}`], ["deploy", "run/1"]]);
  const w = meter(sql);
  store.applyDeploy({ title: `x (#${PR})`, url: "run/1", at: 6 });
  store.applyIssue(ISSUE, { kind: "start", at: 7 }, ROOM);
  assert.equal(w(), 0);
  store.applyIssue(ISSUE, { kind: "verify", ref: "线上实测", at: 8 }, ROOM);
  assert.equal(store.get(ROOM, SEQ)?.stage, "verified");
  store.dropRoom(ROOM);
  assert.deepEqual(store.applyDeploy({ title: `x (#${PR})`, url: "run/2", at: 9 }), []);
});

test("实测只认部署之后: 合入未部署时来的 verify 不改阶段也不写库", () => {
  const { store, sql } = fresh();
  run(store);
  const w = meter(sql);
  store.applyIssue(ISSUE, { kind: "verify", ref: "单测过", at: 5 }, ROOM);
  assert.equal(w(), 0);
  assert.equal(store.get(ROOM, SEQ)?.stage, "merged");
  assert.equal(prOfCommitTitle("feat: x (#2180)"), 2180);
  assert.equal(prOfCommitTitle("perf(cli): 掉线改挂 (#2245) (#2246)"), 2246);
  assert.equal(prOfCommitTitle("chore: 只有 #12"), null);
});

function meter(sql: SqlStorage): () => number {
  const exec = sql.exec.bind(sql);
  let writes = 0;
  sql.exec = ((q: string, ...a: unknown[]) => {
    const r = exec(q, ...(a as never[]));
    writes += r.rowsWritten;
    return r;
  }) as typeof sql.exec;
  return () => writes;
}
