import assert from "node:assert/strict";
import { test } from "node:test";
import { CODEREVIEW_PLUGIN, crReplyText, type CrFinding, type CrRepo, type CrRun, type VcsPrThread } from "@hx-aioa/protocol";
import manifest from "../../plugins/hengxin666.codereview/plugin.json";
import { OWNER, hub, row } from "./sdk-fixture";
import { fakeD1 } from "./d1-fake";

// 逐轮收敛 (#2273 S6): PR 关与重开带着台账走, 线程回复排答复轮, GitHub 上的已解决只记 gh-resolved, 锚丢了进 lost, 连续没审完停开时总评写明原因
const { codeReviewPlugin, CodeReviewService } = await import("../src/codereview/plugin");
const { blankRun } = await import("../src/codereview/schedule");
const { tick } = await import("../src/codereview/dispatch");
const { rerunRun } = await import("../src/codereview/view-pr");
const { readThreads } = await import("../src/gh/pr-review");
const { aop } = await import("../src/aop/run");
const { DEFAULT_BOOK } = await import("../src/prompts/book");
const C = await import("../src/codereview/constants");

const CR = CODEREVIEW_PLUGIN;
const STUB = "t.stub";
const REPO = "o/r";
const T0 = 1_000_000;
const KEY = { uid: OWNER, repo: REPO, number: 7 };
const config = (over: Partial<CrRepo> = {}): CrRepo => ({ uid: OWNER, repo: REPO, enabled: true, context: "diff", rounds: 4, pool: "", notes: "", ignore: [], updated: 1, ...over });
const event = (over: Record<string, unknown> = {}) => ({ users: [OWNER], repo: REPO, action: "synced" as const, number: 7, url: "u", title: "t", body: "", branch: "f", head: "h1", base: "b0", baseRef: "main", draft: false, author: "foo", at: T0, ...over });
const runOf = (over: Partial<CrRun> = {}): CrRun => ({ ...blankRun(OWNER, event(), T0), ...over });
const WINDOW = "const a = 1;\n> const b = a + 1;\nconst c = 3;";
const finding = (over: Partial<CrFinding> = {}): CrFinding => ({ ...KEY, fp: "abcd1234abcd1234abcd1234", track: "abcd", path: "a.ts", line: 2, side: "RIGHT", window: WINDOW, severity: "must", title: "b 算错", body: { why: "w", suggestion: "", evidence: "e" }, status: "open", first: 1, last: 1, thread: "T1", root: 100, url: "", seen: 0, ours: 0, hint: "", reason: "", reopened: 0, ...over });
const PATCH = "@@ -1,3 +1,4 @@\n const a = 1;\n+const b = a + 1;\n const c = 3;\n export { a };";

function setup() {
  const d1 = fakeD1();
  const svc = new CodeReviewService(d1.d1);
  const grants = new Map<string, Record<string, unknown>>();
  const s = { threads: [] as VcsPrThread[], fileText: "x();\nconst a = 1;\nconst b = a + 1;\nconst c = 3;" as string | undefined, comments: [] as Record<string, unknown>[], sends: [] as Record<string, unknown>[], pick: true };
  const stub = {
    id: STUB,
    create: () => null,
    aspects: {
      "codereview.reviewer.pick": async () => (s.pick ? { grant: { id: `ctx_g${grants.size + 1}`, uid: OWNER, target: { gateway: "gw", agentId: "ag", accountId: "acc" } }, token: "hxc_t", name: "评审", mode: "diff" } : { mode: "diff", why: C.CR_NO_AGENT }),
      "vcs.pr.read": async (_x: unknown, jp: { input: { head: string } }) => ({ meta: { title: "t", body: "", author: "foo", head: jp.input.head, base: "b0", draft: false, url: "u" }, files: [{ path: "a.ts", status: "modified", patch: PATCH, added: 1, removed: 0 }], truncated: false }),
      "vcs.pr.file.read": async () => (s.fileText === undefined ? {} : { text: s.fileText }),
      "vcs.pr.threads.read": async () => ({ threads: s.threads }),
      "vcs.pr.comment": async (_x: unknown, jp: { input: Record<string, unknown> }) => (s.comments.push(jp.input), { posted: true, id: 555 }),
      "agent.session.send": async (_x: unknown, jp: { input: Record<string, unknown> }) => (s.sends.push(jp.input), { projectId: "p" }),
      "agent.grant.revoke": async () => ({ revoked: true }),
    },
  };
  const t = hub({ [CR]: { ...codeReviewPlugin, create: () => svc }, [STUB]: stub }, [row(CR, { name: manifest.name, contributes: manifest.contributes }), row(STUB)], { [OWNER]: [CR, STUB] });
  const sql = { exec: () => ({ toArray: () => [{ v: "https://aioa.test" }] }) };
  t.core.ctx = { store: { grant: (id: string) => grants.get(id) ?? null, sql, update: (g: Record<string, unknown>) => grants.set(g.id as string, g), batchGrants: <T>(f: () => Promise<T>) => f() } };
  t.core.prompts = DEFAULT_BOOK;
  const ctx = (t.host as unknown as { ctx: (id: string) => never }).ctx(CR);
  const emit = (over: Record<string, unknown> = {}) => aop.run(t.core as never, "vcs.pr.event", event(over) as never, async () => ({ cards: 0 }));
  const thread = (over: Record<string, unknown>) => aop.run(t.core as never, "vcs.pr.thread", { users: [OWNER], repo: REPO, number: 7, action: "created", root: 100, path: "a.ts", sender: "foo", prAuthor: "foo", at: T0, ...over } as never, async () => ({ handled: false }));
  return { ...t, d1, svc, store: svc.store!, s, ctx, emit, thread };
}

test("PR 关掉台账全进 closed, 重开按关前状态恢复", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ round: 1, reviewed: "h1" }), null);
  await t.store.applyLedger(KEY, [{ kind: "add", finding: finding() }, { kind: "add", finding: finding({ fp: "ffff", track: "ffff", status: "wontfix" }) }]);
  await t.emit({ action: "closed" });
  assert.deepEqual((await t.store.ledger(KEY)).map((f) => f.status), ["closed", "closed"]);
  await t.emit({ action: "reopened" });
  assert.deepEqual((await t.store.ledger(KEY)).map((f) => [f.track, f.status]), [["abcd", "open"], ["ffff", "wontfix"]]);
});

test("作者在线程里回复: 10 分钟后开答复轮, 只核对有新回复的; 我们自己的回复不算; 答复轮用完不再排", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ round: 1, reviewed: "h1" }), null);
  await t.store.applyLedger(KEY, [{ kind: "add", finding: finding() }, { kind: "add", finding: finding({ fp: "ffff", track: "ffff", thread: "T2", root: 200 }) }]);
  assert.deepEqual(await t.thread({ body: crReplyText("abcd", "看到了", 1), comment: 101 }), { handled: true });
  assert.equal((await t.store.run(KEY))!.state, "idle", "自己的回复不排");
  await t.thread({ body: "已改", comment: 102, author: "foo" });
  const run = (await t.store.run(KEY))!;
  assert.deepEqual([run.state, run.due], ["queued", T0 + C.CR_REPLY_DELAY_MS]);
  t.s.threads = [{ id: "T1", root: 100, path: "a.ts", line: 2, outdated: false, resolved: false, comments: [{ id: 100, author: "me", body: "行评", at: 1 }, { id: 102, author: "foo", body: "已改", at: 2 }] }];
  assert.equal(await tick(t.svc, t.ctx, run.due), 1);
  const r = (await t.store.round(KEY, "r1"))!;
  assert.deepEqual([r.kind, r.meta?.talk, r.meta?.seen], ["reply", ["abcd"], { abcd: 102 }]);
  assert.equal(t.s.sends[0]!.title, "评审 o/r#7 第 r1 轮");
  const used = setup();
  await used.store.saveRepo(config());
  await used.store.putRun(runOf({ round: 1, reviewed: "h1", replies: C.CR_REPLY_MAX }), null);
  await used.store.applyLedger(KEY, [{ kind: "add", finding: finding() }]);
  await used.thread({ body: "再说一句", comment: 103 });
  assert.equal((await used.store.run(KEY))!.state, "idle");
});

test("答复轮到点却没有别人的新回复: 不开轮, run 回 idle, 不占次数", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ round: 1, reviewed: "h1", state: "queued", due: T0 }), null);
  await t.store.applyLedger(KEY, [{ kind: "add", finding: finding({ seen: 102 }) }]);
  t.s.threads = [{ id: "T1", root: 100, path: "a.ts", line: 2, outdated: false, resolved: false, comments: [{ id: 102, author: "foo", body: "已改", at: 2 }] }];
  assert.equal(await tick(t.svc, t.ctx, T0), 0);
  const run = (await t.store.run(KEY))!;
  assert.deepEqual([run.state, run.replies], ["idle", 0]);
  assert.equal(await t.store.round(KEY, "r1"), null);
});

test("GitHub 上被标已解决: 条目仍是 open, 只记 gh-resolved; 我们自己刚关的不记; 重开清掉", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ round: 1, reviewed: "h1" }), null);
  await t.store.applyLedger(KEY, [{ kind: "add", finding: finding() }, { kind: "add", finding: finding({ fp: "ffff", track: "ffff", thread: "T2", root: 200, ours: T0 - 1000 }) }]);
  await t.thread({ action: "resolved", thread: "T1", resolved: true, sender: "HengXin666" });
  await t.thread({ action: "resolved", thread: "T2", root: 200, resolved: true });
  const byTrack = async () => new Map((await t.store.ledger(KEY)).map((f) => [f.track, f]));
  let l = await byTrack();
  assert.deepEqual([l.get("abcd")!.status, l.get("abcd")!.hint], ["open", "gh-resolved"]);
  assert.equal(l.get("ffff")!.hint, "", "60 秒内我们自己关的");
  await t.thread({ action: "unresolved", thread: "T1", resolved: false });
  l = await byTrack();
  assert.equal(l.get("abcd")!.hint, "");
});

test("跟进轮开轮前重找锚: 窗口找不到进 lost, 行号挪了跟着改", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ round: 1, reviewed: "h1", head: "h2", state: "queued", due: T0 }), null);
  await t.store.applyLedger(KEY, [{ kind: "add", finding: finding() }, { kind: "add", finding: finding({ fp: "eeee", track: "eeee", window: "> gone();" }) }]);
  assert.equal(await tick(t.svc, t.ctx, T0), 1);
  const l = new Map((await t.store.ledger(KEY)).map((f) => [f.track, f]));
  assert.deepEqual([l.get("abcd")!.status, l.get("abcd")!.line], ["open", 3]);
  assert.equal(l.get("eeee")!.status, "lost");
  assert.equal((await t.store.round(KEY, "2"))!.kind, "follow");
});

test("到顶后在同一提交上点再审一轮: 开跟进轮不是答复轮; 停止评审也收掉在跑的答复轮", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ round: 4, reviewed: "h1", state: "final" }), null);
  await t.store.applyLedger(KEY, [{ kind: "add", finding: finding() }]);
  assert.equal(await rerunRun(t.store, t.ctx, (await t.store.run(KEY))!, T0), true);
  assert.equal(await tick(t.svc, t.ctx, T0), 1);
  const r = (await t.store.round(KEY, "5"))!;
  assert.deepEqual([r.kind, r.prev], ["follow", ""]);
  assert.equal(await t.store.round(KEY, "r1"), null);
  const { stopRun } = await import("../src/codereview/view-pr");
  const s = setup();
  await s.store.saveRepo(config());
  await s.store.putRun(runOf({ round: 1, reviewed: "h1", state: "queued", due: T0 }), null);
  await s.store.applyLedger(KEY, [{ kind: "add", finding: finding() }]);
  s.s.threads = [{ id: "T1", root: 100, path: "a.ts", line: 2, outdated: false, resolved: false, comments: [{ id: 102, author: "foo", body: "已改", at: 2 }] }];
  assert.equal(await tick(s.svc, s.ctx, T0), 1);
  assert.equal(await stopRun(s.store, s.ctx, (await s.store.run(KEY))!, T0 + 1), true);
  assert.equal((await s.store.round(KEY, "r1"))!.state, "failed");
});

test("连续 2 次没审完进 stopped: 总评写明原因", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ round: 1, reviewed: "h1", head: "h2", state: "queued", due: T0, misses: 1, summary: "444" }), null);
  t.s.pick = false;
  await tick(t.svc, t.ctx, T0);
  const run = (await t.store.run(KEY))!;
  assert.equal(run.state, "stopped");
  assert.equal(t.s.comments.length, 1);
  assert.equal(t.s.comments[0]!.edit, 444, "原地更新");
  assert.match(String(t.s.comments[0]!.body), /连续 2 轮没审完, 已停开新轮/);
});

test("vcs.pr.threads.read 的 GitHub 一层: 每串的根评论, 行号, 已解决与最近评论", async () => {
  const svc = { call: async () => ({ status: 200, body: { data: { repository: { pullRequest: { reviewThreads: { nodes: [{ id: "T1", isResolved: true, isOutdated: false, path: "a.ts", line: null, originalLine: 5, root: { nodes: [{ databaseId: 100 }] }, recent: { nodes: [{ databaseId: 101, body: "改了", createdAt: "2026-01-01T00:00:00Z", author: { login: "foo" } }] } }] } } } } } }) };
  const out = await readThreads(svc as never, { uid: "u", repo: "o/r", number: 7 });
  assert.deepEqual(out, [{ id: "T1", root: 100, path: "a.ts", line: 5, outdated: false, resolved: true, comments: [{ id: 101, author: "foo", body: "改了", at: Date.parse("2026-01-01T00:00:00Z") }] }]);
});
