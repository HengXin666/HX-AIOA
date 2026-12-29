import assert from "node:assert/strict";
import { test } from "node:test";
import { CODEREVIEW_PLUGIN, gateSubmission, crDiffFiles, crRoundBudget, renderNumberedDiff, type CrFinding, type CrRepo, type CrRound, type CrRun, type CrSubmission } from "@hx-aioa/protocol";
import manifest from "../../plugins/hengxin666.codereview/plugin.json";
import { OWNER, hub, row } from "./sdk-fixture";
import { fakeD1 } from "./d1-fake";

// 发布 (#2273 S5): 已交的一轮一次发出行评与回复 (假的代码托管模拟 GitHub 按 marker 认已发), 总评原地更新, 轮数 +1, 审过的提交, 清零没审完, 收令牌; 中途挂了重跑不重发
const { codeReviewPlugin, CodeReviewService } = await import("../src/codereview/plugin");
const { publish } = await import("../src/codereview/publish");
const { sweep } = await import("../src/codereview/dispatch");
const { DEFAULT_BOOK } = await import("../src/prompts/book");
const C = await import("../src/codereview/constants");

const CR = CODEREVIEW_PLUGIN;
const STUB = "t.vcs";
const KEY = { uid: OWNER, repo: "o/r", number: 7 };
const T0 = 2_000_000;
const PATCH = "@@ -1,3 +1,5 @@ export function retry() {\n   const token = this.token;\n+  const res = await send(token);\n+  if (res.status === 401) return send(token);\n   return res;\n }";
const FILES = [{ path: "a.ts", status: "modified", patch: PATCH, added: 2, removed: 0 }];
const config = (over: Partial<CrRepo> = {}): CrRepo => ({ uid: OWNER, repo: "o/r", enabled: true, context: "diff", rounds: 4, pool: "", notes: "", ignore: [], updated: 1, ...over });
const runOf = (over: Partial<CrRun> = {}): CrRun => ({ ...KEY, state: "running", head: "h1", base: "b0", reviewed: "", round: 0, replies: 0, misses: 1, due: 0, verdict: "", summary: "", updated: 1, ...over });
const roundOf = (over: Partial<CrRound> = {}): CrRound => ({ ...KEY, n: "1", kind: "full", head: "h1", prev: "", base: "b0", mode: "diff", state: "submitted", grant: "ctx_r1", gateway: "gw", account: "acc", project: "p", tries: 1, review: "", meta: null, at: T0 - 60_000, done: 0, ...over });
const SUB: CrSubmission = { verdicts: [], findings: [{ anchor: { path: "a.ts", side: "RIGHT", line: 2 }, severity: "must", title: "过期后仍用旧令牌", body: "重试带进函数时的旧令牌, 第二次必然 401", evidence: "const res = await send(token);" }], replies: [], summary: "一处必须改" };

type Gh = { reviews: Record<string, unknown>[]; comments: Record<string, unknown>[]; sends: Record<string, unknown>[]; revoked: string[]; marks: Set<string>; failComment: number; body: string };

function setup() {
  const svc = new CodeReviewService(fakeD1().d1);
  const g: Gh = { reviews: [], comments: [], sends: [], revoked: [], marks: new Set(), failComment: 0, body: "Closes #1" };
  const threads: Record<string, { id: string; root: number; url: string }> = {};
  const stub = {
    id: STUB,
    create: () => null,
    aspects: {
      "vcs.pr.read": async () => ({ meta: { title: "修重试", body: g.body, author: "foo", head: "h1", base: "b0", draft: false, url: "https://x/pull/7" }, files: FILES, truncated: false }),
      // 模拟 GitHub: 同一 marker 的 review 已提交就不再发, 只回线程映射
      "vcs.pr.review": async (_s: unknown, jp: { input: { marker: string; comments: { track: string }[] } }) => {
        const x = jp.input;
        const seen = g.marks.has(x.marker);
        if (!seen) {
          g.reviews.push(x);
          g.marks.add(x.marker);
          for (const c of x.comments) threads[c.track] = { id: `T_${c.track}`, root: 100 + Object.keys(threads).length, url: `https://x/pull/7#discussion_r${c.track}` };
        }
        return { posted: !seen, reviewId: `R_${x.marker}`, threads };
      },
      "vcs.pr.comment": async (_s: unknown, jp: { input: Record<string, unknown> }) => {
        if (g.failComment > 0 && g.failComment--) throw new Error("GitHub 502");
        g.comments.push(jp.input);
        return { posted: true, id: (jp.input.edit as number | undefined) ?? 555 };
      },
      "agent.session.send": async (_s: unknown, jp: { input: Record<string, unknown> }) => (g.sends.push(jp.input), { projectId: "p_dev" }),
      "agent.grant.revoke": async (_s: unknown, jp: { input: { grant: { id: string } } }) => (g.revoked.push(jp.input.grant.id), { revoked: true }),
    },
  };
  const t = hub({ [CR]: { ...codeReviewPlugin, create: () => svc }, [STUB]: stub }, [row(CR, { name: manifest.name, contributes: manifest.contributes }), row(STUB)], { [OWNER]: [CR, STUB] });
  const grants = new Map<string, Record<string, unknown>>([
    ["ctx_r1", { id: "ctx_r1", uid: OWNER }],
    ["ctx_r2", { id: "ctx_r2", uid: OWNER }],
    ["ctx_author", { id: "ctx_author", uid: OWNER, target: { gateway: "gw2", agentId: "dev", accountId: "acc_dev", projectId: "p_dev" } }],
  ]);
  t.core.ctx = { store: { grant: (id: string) => grants.get(id) ?? null } };
  t.core.prompts = DEFAULT_BOOK;
  const ctx = (t.host as unknown as { ctx: (id: string) => never }).ctx(CR);
  const store = svc.store!;
  const index = renderNumberedDiff(crDiffFiles(FILES as never)).anchors;
  const submitted = async (sub: CrSubmission, over: Partial<CrRound> = {}, ledger: CrFinding[] = []) => {
    const r = roundOf({ ...over, meta: { submission: sub } });
    const out = gateSubmission({ key: KEY, seq: Number(r.n), submission: sub, index, ledger, budget: crRoundBudget(r.kind, Number(r.n), 4), ignore: [] });
    assert.deepEqual(out.rejected, []);
    await store.applyLedger(KEY, out.ops);
    await store.claimRound(r);
    return r;
  };
  return { svc, store, ctx, g, submitted, alarms: t.alarms };
}

test("一轮发布: 一次 review 带全部行评与 marker, 线程映射记回台账, 总评发出并记 id, 轮记 published, 收令牌, run 轮数 +1 记审过的提交并清零没审完", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf(), null);
  const r = await t.submitted(SUB);
  assert.equal(await publish(t.svc, t.ctx, r, T0), true);
  assert.equal(t.g.reviews.length, 1);
  const rv = t.g.reviews[0] as { marker: string; commit: string; body: string; comments: { path: string; line: number; side: string; body: string }[] };
  assert.equal(rv.marker, "<!-- cr:7:1 -->");
  assert.equal(rv.commit, "h1");
  assert.deepEqual(rv.comments.map((c) => [c.path, c.line, c.side]), [["a.ts", 2, "RIGHT"]]);
  assert.match(rv.comments[0]!.body, /\*\*过期后仍用旧令牌\*\*[\s\S]*`必须改`[\s\S]*<!-- cr:[0-9a-f]{4} -->/);
  const [f] = await t.store.ledger(KEY);
  assert.equal(f!.thread, `T_${f!.track}`);
  assert.match(f!.url, /discussion_r/);
  assert.match(String(t.g.comments[0]!.body), /## 代码评审 · 需改[\s\S]*\[过期后仍用旧令牌\]\(https:\/\/x\/pull\/7#discussion_r/);
  const round = (await t.store.round(KEY, "1"))!;
  assert.deepEqual([round.state, round.review, round.done], ["published", "R_<!-- cr:7:1 -->", T0]);
  assert.deepEqual(t.g.revoked, ["ctx_r1"]);
  const run = (await t.store.run(KEY))!;
  assert.deepEqual([run.state, run.round, run.reviewed, run.misses, run.verdict, run.summary], ["idle", 1, "h1", 0, "changes", "555"]);
  assert.equal(await publish(t.svc, t.ctx, round, T0), false, "已发布的不再发");
});

test("中途挂了 (总评没发出) 轮留在 submitted, 扫描重跑按 marker 认出已发的 review 不重发, 只补完后面几步", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf(), null);
  const r = await t.submitted(SUB);
  t.g.failComment = 1;
  await assert.rejects(publish(t.svc, t.ctx, r, T0), /502/);
  assert.equal((await t.store.round(KEY, "1"))!.state, "submitted");
  await sweep(t.svc, t.ctx, T0 + 1);
  assert.equal(t.g.reviews.length, 1, "review 只发一次");
  assert.equal(t.g.comments.length, 1);
  assert.equal((await t.store.round(KEY, "1"))!.state, "published");
});

test("期间推了新提交按新 head 再排; 到轮次上限进 final 并写最终结论; 没到顶时需改且正文有作者会话就把总评发回它", async () => {
  const t = setup();
  t.g.body = "Closes #1\n作者会话: ctx_author";
  await t.store.saveRepo(config({ rounds: 1 }));
  await t.store.putRun(runOf({ head: "h2" }), null);
  const r = await t.submitted(SUB);
  await publish(t.svc, t.ctx, r, T0);
  const run = (await t.store.run(KEY))!;
  assert.equal(run.state, "final", "到顶优先于再排");
  assert.match(String(t.g.comments[0]!.body), /最终轮新发现或仍未解决, 不再开轮/);
  assert.equal(t.g.sends.length, 0, "最终轮由人处理, 不再发回作者");

  const u = setup();
  u.g.body = t.g.body;
  await u.store.saveRepo(config());
  await u.store.putRun(runOf({ head: "h2" }), null);
  await publish(u.svc, u.ctx, await u.submitted(SUB), T0);
  const moved = (await u.store.run(KEY))!;
  assert.deepEqual([moved.state, moved.due, moved.reviewed], ["queued", T0 + C.CR_DEBOUNCE_MS, "h1"]);
  assert.equal(u.alarms.get(C.CR_DUE_TIMER), T0 + C.CR_DEBOUNCE_MS);
  assert.equal(u.g.sends.length, 1);
  assert.deepEqual([u.g.sends[0]!.gateway, u.g.sends[0]!.accountId, u.g.sends[0]!.projectId], ["gw2", "acc_dev", "p_dev"]);
  assert.match(String(u.g.sends[0]!.text), /第 1 轮代码评审的结论是需改[\s\S]*## 代码评审 · 需改/);
});

test("跟进轮: 已解决的结论回复进原线程并标已解决 (记 ours), 总评原地改同一条, 结论转通过", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf(), null);
  await publish(t.svc, t.ctx, await t.submitted(SUB), T0);
  const [f] = await t.store.ledger(KEY);
  await t.store.putRun({ ...(await t.store.run(KEY))!, state: "running", head: "h1" }, "idle");
  const sub2: CrSubmission = { verdicts: [{ track: f!.track, verdict: "resolved", note: "看到改成读 this.token 了", anchor: { path: "a.ts", side: "RIGHT", line: 3 } }], findings: [], replies: [], summary: "改好了" };
  const r2 = await t.submitted(sub2, { n: "2", kind: "follow", grant: "ctx_r2", prev: "h1" }, [f!]);
  assert.equal(await publish(t.svc, t.ctx, r2, T0 + 10), true);
  const rv = t.g.reviews[1] as { comments: unknown[]; replies: { thread: string; body: string }[]; resolve: string[] };
  assert.deepEqual(rv.comments, []);
  assert.deepEqual(rv.replies.map((x) => x.thread), [f!.thread]);
  assert.match(rv.replies[0]!.body, /看到改成读 this.token 了/);
  assert.deepEqual(rv.resolve, [f!.thread]);
  const [after] = await t.store.ledger(KEY);
  assert.deepEqual([after!.status, after!.ours], ["resolved", T0 + 10]);
  assert.equal(t.g.comments[1]!.edit, 555, "总评原地改");
  assert.match(String(t.g.comments[1]!.body), /## 代码评审 · 通过/);
  const run = (await t.store.run(KEY))!;
  assert.deepEqual([run.round, run.verdict], [2, "pass"]);
});
