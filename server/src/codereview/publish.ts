import { ApiFail, closesIssues, taskChecksOf, crAuthorSession, crPatchHashes, crReplyText, crReviewMark, crVerdictOf, type CrFinding, type CrLedgerOp, type CrRound, type CrRun, type CrVerdictItem } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { revokeGrant, sendSession } from "../ctx/grant-points";
import type { PluginContext } from "../plugins/sdk/types";
import { say } from "../prompts/book";
import { prComment, prReview, type VcsReviewComment } from "../vcs/points";
import { checksRead } from "../vcs/pr-read";
import { verifySettle } from "../ctx/board";
import { CR_DEBOUNCE_MS, CR_DUE_TIMER, CR_ROUND, CR_ROUNDS_DEFAULT, CR_RUN, CR_ROLLBACK_PROMPT, crSessionTitle, crVcsNoPost } from "./constants";
import type { CodeReviewService } from "./plugin";
import { render, verdict, type CrRoute } from "./points";

const NOT_FOUND = 404;

// 发布 (#2273 设计第 5 节第 6, 7 步): 已交的一轮一次发出行评与线程回复, 原地更新总评, 定结论与去向, 收令牌, run 记下审过的提交; 每一步重跑都收敛
const REPLY_ON = new Set<CrVerdictItem["verdict"]>(["resolved", "wontfix", "reopen", "reanchor"]);
const CLOSE_ON = new Set<CrVerdictItem["verdict"]>(["resolved", "wontfix"]);
const HALT = new Set<CrRun["state"]>([CR_RUN.closed, CR_RUN.stopped]);

/** 数字轮号: 答复轮 (r1) 记当前已发布的轮数。 */
export const seqOf = (r: Pick<CrRound, "n">, run: Pick<CrRun, "round"> | null) => (r.n.startsWith("r") ? (run?.round ?? 0) : Number(r.n));

type Plan = { comments: VcsReviewComment[]; replies: { thread: string; body: string }[]; resolve: string[]; unresolve: string[]; closing: Set<string> };

/** 这一轮要发的东西: 本轮新条目的行评, 有线程的结论与回复, 要关与要重开的线程。 */
async function plan(core: Core, round: CrRound, seq: number, ledger: CrFinding[]): Promise<Plan> {
  const sub = round.meta?.submission;
  const byTrack = new Map(ledger.map((f) => [f.track, f]));
  const fresh = round.kind === "reply" ? [] : ledger.filter((f) => f.first === seq && !f.thread && f.status === "open");
  const comments = await Promise.all(fresh.map(async (f) => ({ track: f.track, path: f.path, line: f.line, side: f.side, body: (await render(core, { kind: "line", finding: f, seq })).markdown })));
  const said = new Map((sub?.replies ?? []).map((r) => [r.track, r.body]));
  for (const v of sub?.verdicts ?? []) if (REPLY_ON.has(v.verdict) && !said.has(v.track)) said.set(v.track, v.note);
  const replies = [...said].flatMap(([t, body]) => {
    const thread = byTrack.get(t)?.thread;
    return thread ? [{ thread, body: crReplyText(t, body, seq) }] : [];
  });
  const threadOf = (v: CrVerdictItem) => byTrack.get(v.track)?.thread ?? "";
  const resolve = (sub?.verdicts ?? []).filter((v) => CLOSE_ON.has(v.verdict) && threadOf(v)).map(threadOf);
  const unresolve = (sub?.verdicts ?? []).filter((v) => v.verdict === "reopen" && threadOf(v)).map(threadOf);
  return { comments, replies, resolve, unresolve, closing: new Set([...resolve, ...unresolve]) };
}

/** 新串记回台账, 关与重开过的串记下时刻 (认 webhook 是不是自己触发的), 本轮看过的回复记进 seen (下次只认更新的回复)。 */
function threadOps(ledger: CrFinding[], threads: Record<string, { id: string; root: number; url: string }>, closing: Set<string>, seen: Record<string, number>, now: number): CrLedgerOp[] {
  return ledger.flatMap((f): CrLedgerOp[] => {
    const t = threads[f.track];
    const mapped = t && !f.thread ? { thread: t.id, root: t.root, url: t.url } : {};
    const ours = f.thread && closing.has(f.thread) ? { ours: now } : {};
    const read = (seen[f.track] ?? 0) > f.seen ? { seen: seen[f.track]! } : {};
    const patch = { ...mapped, ...ours, ...read };
    return Object.keys(patch).length ? [{ kind: "set", from: f.status, finding: { ...f, ...patch } }] : [];
  });
}

async function rollback(core: Core, run: CrRun, round: CrRound, author: string, text: string, url: string, title: string): Promise<void> {
  const g = core.ctx.store.grant(author);
  const t = g?.target;
  if (!g || !t?.gateway) return;
  const body = say(core.prompts, CR_ROLLBACK_PROMPT, { repo: run.repo, number: String(run.number), round: round.n, title, url, summary: text });
  await sendSession(core, { uid: g.uid, gateway: t.gateway, agentId: t.agentId, ...(t.accountId ? { accountId: t.accountId } : {}), ...(t.projectId ? { projectId: t.projectId } : {}), title: crSessionTitle(run.repo, run.number, round.n), text: body }).catch((e: unknown) => console.warn("评审需改发回作者会话失败:", e));
}

/** 总评原地更新; 记下的那条被删了 (改不动) 就新发一条。 */
async function postSummary(core: Core, run: CrRun, body: string): Promise<string> {
  const edit = Number(run.summary) || undefined;
  const base = { uid: run.uid, repo: run.repo, number: run.number, body };
  // 只有那条真不在了 (404) 才新发; 别的错抛出, 轮留在 submitted 等补发, 免得每次抖动多一条总评
  const gone = (e: unknown) => {
    if (e instanceof ApiFail && e.status === NOT_FOUND) return { posted: false as const, id: undefined };
    throw e;
  };
  const out = edit ? await prComment(core, { ...base, edit }).catch(gone) : { posted: false as const, id: undefined };
  if (out.posted) return String(out.id ?? edit);
  const fresh = await prComment(core, base);
  return fresh.id ? String(fresh.id) : run.summary;
}

/** run 记下这一轮: 轮数, 审过的提交, 清零没审完, 结论与总评; 到顶进 final, 期间推了新提交就按新 head 再排。 */
async function settleRun(svc: CodeReviewService, ctx: PluginContext, round: CrRound, seq: number, patch: Pick<CrRun, "verdict" | "summary">, route: CrRoute, now: number): Promise<void> {
  const store = svc.store!;
  for (let i = 0; i < 2; i++) {
    const run = await store.run(round);
    if (!run) return;
    const reply = round.kind === "reply";
    const moved = run.head !== round.head;
    const state = HALT.has(run.state) ? run.state : route === "final" ? CR_RUN.final : moved ? CR_RUN.queued : CR_RUN.idle;
    const due = state === CR_RUN.queued ? now + CR_DEBOUNCE_MS : 0;
    const next: CrRun = { ...run, ...patch, round: reply ? run.round : Math.max(run.round, seq), replies: run.replies + (reply ? 1 : 0), reviewed: round.head, misses: 0, state, due, updated: now };
    if (!(await store.putRun(next, run.state))) continue;
    if (due) await ctx.timers.set(CR_DUE_TIMER, due, true);
    return;
  }
}

/** 发布一轮 (submitted → published); GitHub 没发成时轮留在 submitted, 30 分钟的扫描再来。 */
export async function publish(svc: CodeReviewService, ctx: PluginContext, round: CrRound, now = Date.now()): Promise<boolean> {
  const store = svc.store;
  if (!store || round.state !== CR_ROUND.submitted) return false;
  const core = ctx.core();
  const [run, config, ledger] = await Promise.all([store.run(round), store.repo(round.uid, round.repo), store.ledger(round)]);
  const seq = seqOf(round, run);
  const p = await plan(core, round, seq, ledger);
  const out = await prReview(core, { uid: round.uid, repo: round.repo, number: round.number, commit: round.head, body: round.meta?.submission?.summary ?? "", marker: crReviewMark(round.number, round.n), ...p });
  if (!out.posted && !out.reviewId) throw new Error(crVcsNoPost(round.repo));
  await store.applyLedger(round, threadOps(ledger, out.threads, p.closing, round.meta?.seen ?? {}, now));
  const after = await store.ledger(round);
  const rounds = config?.rounds ?? CR_ROUNDS_DEFAULT;
  const final = round.kind !== "reply" && seq >= rounds;
  const pr = await svc.prFor(core, round).catch(() => null);
  const author = pr ? crAuthorSession(pr.meta.body) : undefined;
  const cur = run ?? ({ uid: round.uid, repo: round.repo, number: round.number, summary: "" } as CrRun);
  const v = await verdict(core, { run: cur, round, ledger: after, final, ...(author ? { author } : {}) });
  const ms = now - round.at;
  const summary = (await render(core, { kind: "summary", summary: { repo: round.repo, number: round.number, seq, rounds, verdict: v.verdict, ledger: after, mode: round.mode, base: round.base, head: round.head, ms, final: v.route === "final", ...(round.meta?.agent ? { agent: round.meta.agent } : {}), ...(round.meta?.wsBlock ? { note: `本轮按只看 diff 跑: ${round.meta.wsBlock}` } : {}) } })).markdown;
  const summaryId = await postSummary(core, cur, summary);
  const files = pr ? { files: crPatchHashes(pr.files) } : {};
  if (!(await store.moveRound({ ...round, state: CR_ROUND.published, review: out.reviewId ?? "", done: now, meta: { ...(round.meta ?? {}), ms, ...files } }, round))) return false;
  const g = round.grant ? core.ctx.store.grant(round.grant) : null;
  if (g) await revokeGrant(core, g, "end").catch((e: unknown) => console.warn(`收回评审令牌 ${round.grant} 失败:`, e));
  if (v.route === "rollback" && author && pr) await rollback(core, cur, round, author, summary, pr.meta.url, pr.meta.title);
  await settleRun(svc, ctx, round, seq, { verdict: v.verdict, summary: summaryId }, v.route, now);
  // 评审通过 (#2422): CI 已全绿就把这个 PR 的看板行记完成; 还没跑完的等 vcs.checks.event
  if (v.verdict === "pass" && pr) await verifyPr(core, { uid: round.uid, repo: round.repo, number: round.number, sha: round.head, body: pr.meta.body }).catch((e: unknown) => console.warn(`验收落定失败 ${round.repo}#${round.number}:`, e));
  return true;
}

/** 连续没审完停开时更新总评写明原因 (没发过总评就新发一条), run 记下总评 id。 */
export async function noteStopped(core: Core, store: NonNullable<CodeReviewService["store"]>, run: CrRun, round: CrRound, note: string): Promise<void> {
  const [config, ledger] = await Promise.all([store.repo(run.uid, run.repo), store.ledger(run)]);
  const summary = { repo: run.repo, number: run.number, seq: run.round, rounds: config?.rounds ?? CR_ROUNDS_DEFAULT, verdict: run.verdict || crVerdictOf(ledger), ledger, mode: round.mode, base: round.base, head: round.head, note };
  const id = await postSummary(core, run, (await render(core, { kind: "summary", summary })).markdown);
  if (id === run.summary) return;
  const cur = await store.run(run);
  if (cur) await store.putRun({ ...cur, summary: id }, cur.state);
}

/** 评审通过的 PR 在 sha 上验收 (#2422): 读 check 汇总, 过切点 task.verify.settle (core:board-done); 返回改成已完成的看板行标题。 */
export async function verifyPr(core: Core, x: { uid: string; repo: string; number: number; sha: string; body: string }): Promise<string[]> {
  const checks = taskChecksOf((await checksRead(core, { uid: x.uid, repo: x.repo, sha: x.sha })).checks);
  return (await verifySettle(core, { uid: x.uid, repo: x.repo, pr: x.number, sha: x.sha, review: "pass", checks, closes: closesIssues(x.body), now: Date.now() })).done;
}
