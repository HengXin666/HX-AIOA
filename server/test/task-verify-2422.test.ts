import assert from "node:assert/strict";
import { test } from "node:test";
import { BOARD_GROUP, TODO_PLUGIN, taskRowOfPr, type VcsChecks } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { checksOf } from "../src/gh/pr-read";
import { verifyPr } from "../src/codereview/publish";
import { OWNER_UID, chatCore } from "./chat-core";

// 评审通过加 CI 全绿写完成 (#2422): 这个 PR 的看板行以服务端角色改已完成, 说明带 repo#pr@sha; 只评审通过但 CI 红或没跑完仍是待验收
const SHA = "abcdef1234567";
const PR = "https://github.com/o/r/pull/7";

function setup(checks: VcsChecks) {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(t.sql), () => OWNER_UID, (fn) => fn());
  const read = { plugin: "gh", run: async () => ({ checks }) };
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: { aspects: (p: string) => (p === "vcs.checks.read" ? [read] : []), get: () => ({ todos }), publish: () => undefined },
  });
  todos.upsert(BOARD_GROUP, [
    { id: "b.g.fix", title: "修登录", state: "needs_verify", link: PR, who: "Hark" },
    { id: "b.g.doc", title: "写文档", state: "doing", repo: "o/r", issue: 42 },
    { id: "b.g.other", title: "别的 PR", state: "needs_verify", link: "https://github.com/o/r/pull/70" },
  ], 1, OWNER_UID);
  const state = (id: string) => todos.get(BOARD_GROUP, id, OWNER_UID);
  return { core: t.core, state };
}
const verify = (core: never) => verifyPr(core, { uid: OWNER_UID, repo: "o/r", number: 7, sha: SHA, body: "修登录\n\nCloses #42" });

test("评审通过且 CI 全绿: link 是这个 PR 与 Closes 的 issue 两行改已完成, 说明带 repo#pr@sha; 别的 PR 不动", async () => {
  const t = setup("green");
  assert.deepEqual((await verify(t.core as never)).sort(), ["修登录", "写文档"]);
  assert.equal(t.state("b.g.fix")?.state, "done");
  assert.match(t.state("b.g.fix")?.note ?? "", /验收通过: o\/r#7@abcdef1 \(评审通过, CI 全绿\)/);
  assert.equal(t.state("b.g.doc")?.state, "done");
  assert.equal(t.state("b.g.other")?.state, "needs_verify", "PR 号只差后缀的不算");
});

test("只评审通过, CI 红或还没跑完或读不到: 仍是待验收", async () => {
  for (const c of ["red", "pending", "unknown"] as const) {
    const t = setup(c);
    assert.deepEqual(await verify(t.core as never), [], c);
    assert.equal(t.state("b.g.fix")?.state, "needs_verify", c);
  }
});

test("check-runs 汇总: 跳过与中性算过, 有失败为红, 还有没跑完或一个都没有为没跑完", () => {
  const ok = { status: "completed", conclusion: "success" };
  assert.equal(checksOf([ok, { status: "completed", conclusion: "skipped" }, { status: "completed", conclusion: "neutral" }]), "green");
  assert.equal(checksOf([ok, { status: "completed", conclusion: "failure" }, { status: "in_progress" }]), "red");
  assert.equal(checksOf([ok, { status: "queued" }]), "pending");
  assert.equal(checksOf([]), "pending");
});

test("看板行认 PR: link 指向它 (带路径后缀也算) 或同仓库且 issue 在 Closes 里", () => {
  assert.ok(taskRowOfPr({ link: `${PR}/files` }, "o/r", 7, []));
  assert.ok(!taskRowOfPr({ link: `${PR}0` }, "o/r", 7, []));
  assert.ok(taskRowOfPr({ repo: "O/R", issue: 3 }, "o/r", 7, [3]));
  assert.ok(!taskRowOfPr({ repo: "o/x", issue: 3 }, "o/r", 7, [3]));
});
