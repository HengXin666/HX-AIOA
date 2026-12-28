import assert from "node:assert/strict";
import { test } from "node:test";
import { SYSTEM_CHANNEL, applyBindingEvent, bindingNotice, type Binding, type EventEnvelope } from "@hx-aioa/protocol";
import { emitDeploy, emitIssueState, emitPr } from "../src/github/vcs-points";
import { notifyBindings } from "../src/topic/binding-notify";
import type { BindingStep } from "../src/topic/binding-store";
import { OWNER_UID, chatCore } from "./chat-core";

// #2259 落定上线主动通知: 前进到合入 / 部署 / 实测与新标假完成各提醒一次, 重放不提醒; #2171 假完成标上与证据补齐后去掉
const ROOM = "100008";
const ISSUE = 2127;
const PR_WEB = 2141;
const PR_APP = 2156;
const REPO = "o/r";
const SAID = "群文件处能看到并用上沉淀方案的线上实测, 别再空壳";

async function world() {
  const t = chatCore([]);
  Object.assign(t.core, { files: { track: async () => {} }, config: { tz: async () => "Asia/Shanghai" } });
  const orig = await t.store.put({ id: "m_said", seq: 0, ts: Date.UTC(2026, 11, 27, 4), kind: "event", by: OWNER_UID, source: { id: "user:owner", name: "主人" }, channel: ROOM, priority: "happening", data: { title: SAID, severity: "normal" } } as never);
  const binds = t.core.chats.bindings;
  binds.apply(ROOM, orig.seq, { kind: "dispatch", agent: "Hark", topic: 23915, issue: ISSUE, at: 1 });
  const inbox = async () => ((await t.store.inChannel(SYSTEM_CHANNEL, 0, 100)) as EventEnvelope[]).filter((e) => !e.deleted);
  const pr = (action: "opened" | "closed", merged: boolean, number: number, body: string, at: number) =>
    emitPr(t.core, "pull_request", { action, repository: { full_name: REPO }, pull_request: { number, merged, html_url: `https://github.com/${REPO}/pull/${number}`, title: "x", body, head: { ref: `hxoa/a-b-i${ISSUE}` } } }, [OWNER_UID], at);
  const deploy = (n: number, at: number) =>
    emitDeploy(t.core, "workflow_run", { action: "completed", repository: { full_name: REPO, default_branch: "main" }, workflow_run: { name: "部署", path: ".github/workflows/deploy.yml", head_branch: "main", conclusion: "success", html_url: `run/${n}`, head_commit: { message: `feat: x (#${n})` } } }, at);
  return { t, seq: orig.seq, binds, inbox, pr, deploy, now: () => binds.get(ROOM, orig.seq)! };
}

test("#2127 形态: issue 随合入关了, 安卓 PR 还开着 -> 合入那一条带上假完成; 重放 0 条; 部署再提醒, 实测后假完成去掉", async () => {
  const w = await world();
  await w.pr("opened", false, PR_WEB, `Closes #${ISSUE}`, 2);
  await w.pr("opened", false, PR_APP, `Refs #${ISSUE}`, 3);
  assert.equal((await w.inbox()).length, 0, "打开 PR 不提醒");

  await w.pr("closed", true, PR_WEB, `Closes #${ISSUE}`, 4);
  assert.equal(w.now().stage, "merged");
  assert.equal(w.now().fake, "open-pr");
  let box = await w.inbox();
  assert.equal(box.length, 1, "合入与假完成同一次前进只发一条");
  assert.match(box[0]!.data.summary ?? box[0]!.data.title, /你 12-27 说的「群文件处能看到并用上沉淀方案的线上实测,…」已合入 PR #2141 · 议题#23915 · issue #2127; 假完成: PR #2156 还开着/);
  assert.deepEqual(box[0]!.data.open, { to: "chat", channel: ROOM, seq: w.seq });

  // 同一事件重放: 不写库也不提醒
  await w.pr("closed", true, PR_WEB, `Closes #${ISSUE}`, 5);
  await emitIssueState(w.t.core, "issues", { action: "closed", issue: { number: ISSUE } }, 6);
  assert.equal((await w.inbox()).length, 1);

  await w.deploy(PR_WEB, 7);
  await w.deploy(PR_WEB, 8);
  box = await w.inbox();
  assert.equal(box.length, 2);
  assert.match(box[1]!.data.summary ?? box[1]!.data.title, /已部署上线 PR #2141.*假完成: PR #2156 还开着/);
  assert.equal(w.now().fake, "open-pr", "开着的 PR 要等实测");

  const steps: BindingStep[] = [];
  w.binds.applyIssue(ISSUE, { kind: "verify", ref: "线上实测通过", at: 9 }, ROOM, steps);
  assert.equal(await notifyBindings(w.t.core, steps), 1);
  assert.equal(w.now().stage, "verified");
  assert.equal(w.now().fake, undefined, "证据补齐后标记消失");
  assert.equal(await notifyBindings(w.t.core, []), 0);
  assert.equal((await w.inbox()).length, 3);
});

test("issue 手动关了没合入: 标假完成 (no-deploy) 提醒一次; 重开去掉标记; 不认得的 issue 不写", async () => {
  const w = await world();
  await emitIssueState(w.t.core, "issues", { action: "closed", issue: { number: ISSUE } }, 2);
  assert.equal(w.now().fake, "no-deploy");
  let box = await w.inbox();
  assert.equal(box.length, 1);
  assert.equal(box[0]!.priority, "need_me");
  assert.match(box[0]!.data.summary ?? box[0]!.data.title, /的 issue 都关了 · 议题#23915 · issue #2127; 假完成: 还没部署上线/);
  await emitIssueState(w.t.core, "issues", { action: "closed", issue: { number: ISSUE } }, 3);
  assert.equal((await w.inbox()).length, 1, "重放不再提醒");
  await emitIssueState(w.t.core, "issues", { action: "reopened", issue: { number: ISSUE } }, 4);
  assert.equal(w.now().fake, undefined);
  await emitIssueState(w.t.core, "issues", { action: "closed", issue: { number: 9 } }, 5);
  box = await w.inbox();
  assert.equal(box.length, 1, "不认得的 issue 不写不提醒");
});

test("没开着的 PR 时合入不报假完成 (部署跟在合入后), 只标记; 没合就关的 PR 不算开着", async () => {
  const w = await world();
  await w.pr("opened", false, PR_WEB, `Closes #${ISSUE}`, 2);
  await w.pr("opened", false, PR_APP, `Refs #${ISSUE}`, 3);
  await w.pr("closed", false, PR_APP, `Refs #${ISSUE}`, 4);
  assert.deepEqual(w.now().droppedPrs, [PR_APP]);
  await w.pr("closed", true, PR_WEB, `Closes #${ISSUE}`, 5);
  assert.equal(w.now().fake, "no-deploy");
  const box = await w.inbox();
  assert.equal(box.length, 1);
  assert.doesNotMatch(box[0]!.data.summary ?? box[0]!.data.title, /假完成/);
  await w.deploy(PR_WEB, 6);
  assert.equal(w.now().fake, undefined);
  assert.equal((await w.inbox()).length, 2);
});

test("reducer: 老行 (没有新字段) 重放 JSON 不变; bindingNotice 只认前进", () => {
  const key = { room: ROOM, seq: 1 };
  const old: Binding = { room: ROOM, seq: 1, topic: 5, issues: [ISSUE], prs: [PR_WEB], agents: ["Hark"], stage: "pr", evidence: [{ kind: "pr", ref: "u", at: 1 }], updatedAt: 1 };
  assert.equal(applyBindingEvent(old, key, { kind: "dispatch", agent: "Hark", issue: ISSUE, at: 2 }), old);
  assert.equal(applyBindingEvent(old, key, { kind: "pr", action: "opened", pr: PR_WEB, url: "u", at: 2 }), old);
  const m = applyBindingEvent(old, key, { kind: "pr", action: "merged", pr: PR_WEB, url: "u", closes: [ISSUE], at: 3 });
  assert.deepEqual(bindingNotice(old, m), { stage: "merged" });
  assert.equal(bindingNotice(m, m), null);
  const d = applyBindingEvent(m, key, { kind: "deploy", ref: "run", at: 4 });
  assert.deepEqual(bindingNotice(m, d), { stage: "deployed" });
  assert.equal(bindingNotice(d, applyBindingEvent(d, key, { kind: "start", agent: "x", at: 5 })), null);
});
