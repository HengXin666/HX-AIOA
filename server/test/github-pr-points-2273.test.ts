import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChainAspect } from "../src/aop/run";
import type { Core } from "../src/core";
import { github } from "../src/adapters/github";
import { emitPr, emitThread } from "../src/github/vcs-points";
import { OWNER_UID, chatCore } from "./chat-core";

// #2273 S4 事件半边: synchronize / reopened 过 vcs.pr.event 并带 head, base, draft, author; 行评与讨论串过 vcs.pr.thread
const REPO = "o/r";
const AT = 1_700_000_000_000;
const USERS = [OWNER_UID];
const PR = { number: 7, html_url: `https://github.com/${REPO}/pull/7`, title: "feat: x", body: "Closes #3", draft: false, merged: false, user: { login: "author" }, head: { ref: "hxoa/x-i3", sha: "h1" }, base: { ref: "main", sha: "b1" } };
const COMMENT = { id: 101, path: "src/a.ts", line: 12, side: "RIGHT", body: "改一下", user: { login: "bot" } };

function world() {
  const t = chatCore([]);
  const seen: Record<string, unknown[]> = {};
  const spy = (point: string): ChainAspect => ({ plugin: "x.spy", run: async (x: unknown, next) => ((seen[point] ??= []).push(x), next()) });
  const aspects: Record<string, ChainAspect[]> = { "vcs.pr.event": [spy("vcs.pr.event")], "vcs.pr.thread": [spy("vcs.pr.thread")] };
  Object.assign(t.core, { l2a: { ...t.core.l2a, aspects: (p: string) => aspects[p] ?? [] } });
  const bound: string[] = [];
  const binds = t.core.chats.bindings;
  const applyPr = binds.applyPr.bind(binds);
  binds.applyPr = (x, steps) => (bound.push(x.action), applyPr(x, steps));
  return { core: t.core as Core, seen, bound };
}

const prHook = (action: string, pr: object = PR) => ({ action, repository: { full_name: REPO }, pull_request: pr, sender: { login: "author" } });

test("pull_request synchronize: vcs.pr.event 动作 synced, 带 head / base sha, 目标分支, draft, 作者; 原话绑定不记", async () => {
  const w = world();
  await emitPr(w.core, "pull_request", prHook("synchronize", { ...PR, draft: true, head: { ref: "hxoa/x-i3", sha: "h2" } }), USERS, AT);
  assert.deepEqual(w.seen["vcs.pr.event"], [{ users: USERS, repo: REPO, action: "synced", number: 7, url: PR.html_url, title: PR.title, body: PR.body, branch: "hxoa/x-i3", head: "h2", base: "b1", baseRef: "main", draft: true, author: "author", at: AT }]);
  assert.deepEqual(w.bound, []);
});

test("pull_request reopened: vcs.pr.event 动作 reopened; 原话绑定照旧按打开记; 别的动作 (labeled) 不发", async () => {
  const w = world();
  await emitPr(w.core, "pull_request", prHook("reopened"), USERS, AT);
  await emitPr(w.core, "pull_request", prHook("labeled"), USERS, AT);
  await emitPr(w.core, "pull_request", prHook("ready_for_review"), USERS, AT);
  assert.deepEqual(w.seen["vcs.pr.event"]?.map((x) => (x as { action: string }).action), ["reopened", "opened"]);
  assert.deepEqual(w.bound, ["opened", "opened"]);
});

test("pull_request_review_comment created (回复) / edited: vcs.pr.thread 带根评论, 回复谁, 文件行侧, 正文, 作者, sender, PR 作者", async () => {
  const w = world();
  const reply = { ...COMMENT, id: 102, in_reply_to_id: 101, line: null, side: "LEFT", body: "已改", user: { login: "author" } };
  await emitThread(w.core, "pull_request_review_comment", { action: "created", repository: { full_name: REPO }, pull_request: PR, comment: reply, sender: { login: "author" } }, USERS, AT);
  await emitThread(w.core, "pull_request_review_comment", { action: "edited", repository: { full_name: REPO }, pull_request: PR, comment: COMMENT, sender: { login: "bot" } }, USERS, AT);
  await emitThread(w.core, "pull_request_review_comment", { action: "deleted", repository: { full_name: REPO }, pull_request: PR, comment: COMMENT, sender: { login: "bot" } }, USERS, AT);
  assert.deepEqual(w.seen["vcs.pr.thread"], [
    { users: USERS, repo: REPO, number: 7, action: "created", sender: "author", prAuthor: "author", at: AT, root: 101, comment: 102, replyTo: 101, path: "src/a.ts", side: "LEFT", body: "已改", author: "author" },
    { users: USERS, repo: REPO, number: 7, action: "edited", sender: "bot", prAuthor: "author", at: AT, root: 101, comment: 101, path: "src/a.ts", line: 12, side: "RIGHT", body: "改一下", author: "bot" },
  ]);
});

test("pull_request_review_thread resolved / unresolved: vcs.pr.thread 带串 id, 根评论与锚点, resolved", async () => {
  const w = world();
  const thread = { node_id: "PRRT_1", comments: [COMMENT, { ...COMMENT, id: 102, in_reply_to_id: 101 }] };
  for (const action of ["resolved", "unresolved"]) await emitThread(w.core, "pull_request_review_thread", { action, repository: { full_name: REPO }, pull_request: PR, thread, sender: { login: "owner" } }, USERS, AT);
  const base = { users: USERS, repo: REPO, number: 7, sender: "owner", prAuthor: "author", at: AT, thread: "PRRT_1", root: 101, path: "src/a.ts", line: 12, side: "RIGHT" };
  assert.deepEqual(w.seen["vcs.pr.thread"], [
    { ...base, action: "resolved", resolved: true },
    { ...base, action: "unresolved", resolved: false },
  ]);
});

test("别的事件不发 vcs.pr.thread; 两种行评事件不进消息流", async () => {
  const w = world();
  await emitThread(w.core, "issue_comment", { action: "created", repository: { full_name: REPO }, issue: { number: 7 }, comment: COMMENT }, USERS, AT);
  await emitThread(w.core, "pull_request", prHook("opened"), USERS, AT);
  assert.equal(w.seen["vcs.pr.thread"], undefined);
  for (const kind of ["pull_request_review_comment", "pull_request_review_thread"]) {
    const out = github({ body: { action: "created", repository: { full_name: REPO }, pull_request: PR, comment: COMMENT }, headers: new Headers({ "X-GitHub-Event": kind }), source: { name: "gh" } });
    assert.deepEqual(out, [], kind);
  }
});
