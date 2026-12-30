import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_IDLE_MS, CTX_BRIDGE_PUSH_QUIET_MS, CTX_BRIDGE_QUIET_MS, TASK_DONE_ASK_VERIFY, TASK_DONE_NO_EVIDENCE, TODO_DONE_SELF, TODO_STATES, BOARD_STATES, TURN_SETTLE_CAUSE_LABEL, parseMsgCard, taskDoneVerifyOnly, taskEvidenceText, turnApply, type TaskDoneEvidence, type TaskDoneGuardIn } from "@hx-aioa/protocol";

// 回合落定与任务完成拆开 (#2422): 协议层的待验收态, 落定原因与 task.done.guard 的 core:verify-only
const head = { title: "t", who: "云", at: 1 };
const ev: TaskDoneEvidence = { repo: "o/r", pr: 7, sha: "abcdef1234", review: "pass", checks: "green" };
const guard = (over: Partial<TaskDoneGuardIn>): TaskDoneGuardIn => ({ uid: "u", writer: { kind: "agent", id: "g1", name: "云" }, item: { id: "b.g1.x", from: "doing", board: true }, ...over });

test("待验收是看板与待办都认的状态, 排在已完成前", () => {
  assert.ok(TODO_STATES.indexOf("needs_verify") === TODO_STATES.indexOf("done") - 1);
  assert.ok(BOARD_STATES.includes("needs_verify"));
});

test("回合卡落定写已停下加原因, 不写已完成; 后续回复回到进行中时原因清掉", () => {
  const going = turnApply(null, { op: "append", parts: [{ type: "markdown", text: "好的" }] }, head, 2);
  const settled = turnApply(going, { op: "settle", state: "done", cause: "idle2m" }, head, 3);
  assert.equal(settled.cause, "idle2m");
  assert.equal(settled.face?.state.label, "已停下 · 安静 2 分钟");
  assert.notEqual(settled.face?.state.tone, "success");
  const parsed = parseMsgCard(JSON.parse(JSON.stringify(settled)));
  assert.ok(typeof parsed !== "string" && parsed.cause === "idle2m");
  const again = turnApply({ ...settled, state: "error" }, { op: "append", parts: [{ type: "markdown", text: "接着" }] }, head, 4);
  assert.equal(again.state, "going");
  assert.equal(again.cause, undefined);
});

test("落定原因的文案和盯梢的时长常量对得上", () => {
  const min = (ms: number) => `${ms / 60_000} 分钟`;
  assert.equal(TURN_SETTLE_CAUSE_LABEL.idle2m, `安静 ${min(CTX_BRIDGE_IDLE_MS)}`);
  assert.equal(TURN_SETTLE_CAUSE_LABEL.quiet30m, `安静 ${min(CTX_BRIDGE_QUIET_MS)}`);
  assert.equal(TURN_SETTLE_CAUSE_LABEL.quiet6h, `安静 ${CTX_BRIDGE_PUSH_QUIET_MS / 3_600_000} 小时`);
});

test("core:verify-only: Agent 写看板行 done 不放行并提示写 needs_verify", () => {
  assert.deepEqual(taskDoneVerifyOnly(guard({})), { allow: false, why: TASK_DONE_ASK_VERIFY });
  assert.deepEqual(taskDoneVerifyOnly(guard({ evidence: ev })), { allow: false, why: TASK_DONE_ASK_VERIFY });
});

test("core:verify-only: 评审通过加 CI 绿放行, CI 红或待定不放行; 人和服务端照常; 本来就是 done 不拦", () => {
  assert.equal(taskDoneVerifyOnly(guard({ writer: { kind: "review", id: "review-node" }, evidence: ev })).allow, true);
  assert.deepEqual(taskDoneVerifyOnly(guard({ writer: { kind: "review", id: "review-node" }, evidence: { ...ev, checks: "red" } })), { allow: false, why: TASK_DONE_NO_EVIDENCE });
  assert.equal(taskDoneVerifyOnly(guard({ writer: { kind: "ci", id: "gh" }, evidence: { ...ev, checks: "pending" } })).allow, false);
  assert.equal(taskDoneVerifyOnly(guard({ writer: { kind: "owner", id: "u" } })).allow, true);
  assert.equal(taskDoneVerifyOnly(guard({ writer: { kind: "server", id: "core:board-done" } })).allow, true);
  assert.equal(taskDoneVerifyOnly(guard({ item: { id: "x", from: "done", board: true } })).allow, true);
  assert.equal(taskEvidenceText(ev), "o/r#7@abcdef1");
});

test("core:verify-only: 生活待办只拦负责人勾自己的活", () => {
  assert.deepEqual(taskDoneVerifyOnly(guard({ item: { id: "t1", board: false, who: "云" } })), { allow: false, why: TODO_DONE_SELF });
  assert.equal(taskDoneVerifyOnly(guard({ item: { id: "t1", board: false, who: "别人" } })).allow, true);
});
