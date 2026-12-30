import { type GithubTrendError, type GithubTrendSync, githubTrendSync, githubTrendSyncLabel } from "@hx-aioa/protocol";
import { s } from "../adapters/types";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { prEvent, type GrantAdvices, type GrantPoints } from "../ctx/grant-points";
import { type Obj, num, obj } from "./map";
import type { BindingStep, DeployFact } from "../topic/binding-store";
import { notifyBindings } from "../topic/binding-notify";
import type { GithubService } from "./service";

type PrIn = GrantPoints["vcs.pr.event"]["in"];
const TREND_SYNC = "github.trend.sync";
const THREAD = "vcs.pr.thread";

// GitHub 插件发的切点 (契约登记在协议 AOP_POINTS): 走势快照新不新鲜 (#2074), tz 为看的人的时区, label 按它写时刻
// vcs.pr.thread (#2273): PR 行评的新建 / 改与讨论串的已解决 / 重开; root 是讨论串第一条评论的 id, thread 是串的 GraphQL id (只有串事件带), comment / replyTo / body / author 只有评论事件带
export type GithubPoints = {
  "github.trend.sync": { in: { uid: string; syncedAt?: number; errors?: GithubTrendError[]; now: number; tz: string }; out: GithubTrendSync & { label: string } };
  "vcs.checks.event": { in: { users: string[]; repo: string; sha: string; prs: number[]; conclusion: string; at: number }; out: { handled: boolean } };
  "vcs.pr.thread": { in: { users: string[]; repo: string; number: number; action: PrThreadAction; thread?: string; root: number; comment?: number; replyTo?: number; path: string; line?: number; side?: PrSide; body?: string; author?: string; resolved?: boolean; sender: string; prAuthor: string; at: number }; out: { handled: boolean } };
};
type PrThreadAction = "created" | "edited" | "resolved" | "unresolved";
type PrSide = "LEFT" | "RIGHT";
type ThreadIn = GithubPoints[typeof THREAD]["in"];

const hhmm = (tz: string) => {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  return (ts: number) => {
    const p = Object.fromEntries(f.formatToParts(ts).map((x) => [x.type, x.value]));
    return `${p.month}-${p.day} ${p.hour}:${p.minute}`;
  };
};

/** 走势新不新鲜 (#2074): core: 协议 githubTrendSync, 再按时区写一句; 插件可改提示或判定。 */
export const trendSync = (core: Core, x: GithubPoints[typeof TREND_SYNC]["in"]) =>
  aop.run(core, TREND_SYNC, x, async (y) => {
    const r = githubTrendSync(y, y.now);
    return { ...r, label: githubTrendSyncLabel(r, hhmm(y.tz)) };
  });
const OPEN = "opened";
const OPENED = new Set([OPEN, "edited", "ready_for_review"]);
const SYNCED = "synced";
const REOPENED = "reopened";
const PR_ACTS: Record<string, PrIn["action"]> = { synchronize: SYNCED, [REOPENED]: REOPENED };

function prAction(action: string, merged: boolean): PrIn["action"] | null {
  if (action === "closed") return merged ? "merged" : "closed";
  return OPENED.has(action) ? OPEN : (PR_ACTS[action] ?? null);
}

/** GitHub 的 pull_request webhook 换成切点 vcs.pr.event 的入参: 合入, 打开 (含改了正文, 转可评审), 推了新提交, 重开, 没合就关; 其余动作不过切点。 */
export function prInput(kind: string, body: unknown, users: string[], now: number): PrIn | null {
  if (kind !== "pull_request") return null;
  const b = obj(body);
  const pr = obj(b.pull_request);
  const act = prAction(s(b.action), pr.merged === true);
  const number = num(pr.number) ?? 0;
  if (!act || !number) return null;
  const head = obj(pr.head);
  const base = obj(pr.base);
  return { users, repo: s(obj(b.repository).full_name), action: act, number, url: s(pr.html_url), title: s(pr.title), body: s(pr.body), branch: s(head.ref), head: s(head.sha), base: s(base.sha), baseRef: s(base.ref), draft: pr.draft === true, author: s(obj(pr.user).login), at: now };
}

/** webhook 落进 GitHub 页面之后, PR 事件过切点 vcs.pr.event (#612 P11): 谁接 (如工作区映射的进度卡) GitHub 插件不知道; 原话绑定只认打开 / 合入 / 关掉, 重开按打开记, 推新提交不记。 */
export async function emitPr(core: Core, kind: string, body: unknown, users: string[], now = Date.now()): Promise<void> {
  const x = prInput(kind, body, users, now);
  if (!x) return;
  await prEvent(core, x);
  if (x.action === SYNCED) return;
  const steps: BindingStep[] = [];
  core.chats.bindings.applyPr({ ...x, action: x.action === REOPENED ? OPEN : x.action }, steps);
  await notifyBindings(core, steps);
}

const REVIEW_COMMENT = "pull_request_review_comment";
const REVIEW_THREAD = "pull_request_review_thread";
const THREAD_ACTS = new Set<string>(["created", "edited", "resolved", "unresolved"]);
const SIDES = new Set<string>(["LEFT", "RIGHT"]);

/** 一条行评里讨论串共有的几项: 文件, 行, 哪一侧。 */
function anchorOf(c: Obj): Pick<ThreadIn, "path" | "line" | "side"> {
  const line = num(c.line);
  const side = s(c.side);
  return { path: s(c.path), ...(line ? { line } : {}), ...(SIDES.has(side) ? { side: side as PrSide } : {}) };
}

/** GitHub 的 pull_request_review_comment (created / edited) 与 pull_request_review_thread (resolved / unresolved) 换成切点 vcs.pr.thread 的入参; 删评论与别的动作不过切点。 */
export function threadInput(kind: string, body: unknown, users: string[], now: number): ThreadIn | null {
  if (kind !== REVIEW_COMMENT && kind !== REVIEW_THREAD) return null;
  const b = obj(body);
  const action = s(b.action);
  const pr = obj(b.pull_request);
  const number = num(pr.number) ?? 0;
  if (!THREAD_ACTS.has(action) || !number) return null;
  const head = { users, repo: s(obj(b.repository).full_name), number, action: action as PrThreadAction, sender: s(obj(b.sender).login), prAuthor: s(obj(pr.user).login), at: now };
  if (kind === REVIEW_COMMENT) {
    const c = obj(b.comment);
    const comment = num(c.id);
    const replyTo = num(c.in_reply_to_id);
    if (!comment) return null;
    return { ...head, root: replyTo ?? comment, comment, ...(replyTo ? { replyTo } : {}), ...anchorOf(c), body: s(c.body), author: s(obj(c.user).login) };
  }
  const t = obj(b.thread);
  const first = obj(Array.isArray(t.comments) ? t.comments[0] : undefined);
  const root = num(first.id);
  if (!root) return null;
  return { ...head, thread: s(t.node_id), root, ...anchorOf(first), resolved: action === "resolved" };
}

/** PR 行评与讨论串事件过切点 vcs.pr.thread (#2273): 谁认这个串 (如代码评审插件) GitHub 插件不知道; core: 没人接。 */
export async function emitThread(core: Core, kind: string, body: unknown, users: string[], now = Date.now()): Promise<void> {
  const x = threadInput(kind, body, users, now);
  if (x) await aop.run(core, THREAD, x, async () => ({ handled: false }));
}

const DEPLOY_RE = /deploy|部署/i;

/** GitHub 的 workflow_run webhook 认部署成功 (#2169 第 4 步): 跑完且成功, 在默认分支, 工作流文件名或名字带 deploy / 部署; 给跑在哪个提交的标题与运行链接。 */
export function deployInput(kind: string, body: unknown, now: number): DeployFact | null {
  if (kind !== "workflow_run") return null;
  const b = obj(body);
  const run = obj(b.workflow_run);
  if (s(b.action) !== "completed" || s(run.conclusion) !== "success") return null;
  const main = s(obj(b.repository).default_branch) || "main";
  if (s(run.head_branch) !== main || !DEPLOY_RE.test(`${s(run.path).split("/").pop()} ${s(run.name)}`)) return null;
  return { title: s(obj(run.head_commit).message), url: s(run.html_url), at: now };
}

/** 部署成功的运行记进跟那个 PR 的原话绑定 (deployed + 部署证据), 前进了就提醒说原话的人。 */
export async function emitDeploy(core: Core, kind: string, body: unknown, now = Date.now()): Promise<void> {
  const x = deployInput(kind, body, now);
  if (!x) return;
  const steps: BindingStep[] = [];
  core.chats.bindings.applyDeploy(x, steps);
  await notifyBindings(core, steps);
}

/** GitHub 的 issues webhook 关与重开 (#2171 假完成): 记进跟这个 issue 的原话, 只按 issue 反查表取, 不认得的不写。 */
export async function emitIssueState(core: Core, kind: string, body: unknown, now = Date.now()): Promise<void> {
  if (kind !== "issues") return;
  const b = obj(body);
  const action = s(b.action);
  const issue = num(obj(b.issue).number);
  if (!issue || (action !== "closed" && action !== "reopened")) return;
  const steps: BindingStep[] = [];
  core.chats.bindings.applyIssue(issue, { kind: "issue-state", issue, closed: action === "closed", at: now }, undefined, steps);
  await notifyBindings(core, steps);
}

/** 切点 vcs.issue.read 上 GitHub 插件的一层: 在这个账号关注的仓库里找这个号的 issue, 正好一个仓库有才给。 */
export const GITHUB_ASPECTS: GrantAdvices<GithubService> = {
  "vcs.issue.read": async (svc, jp, next) => {
    const x = jp.input;
    const a = svc.of(x.uid);
    const hits = (await a.store.repoIndex()).flatMap((m) => a.store.issues(m.repo).filter((i) => i.number === x.number).map((i) => ({ repo: m.repo, i })));
    const hit = hits.length === 1 ? hits[0]! : null;
    return hit ? { title: hit.i.title, url: hit.i.url, repo: hit.repo } : next();
  },
  // 落实总账 (#2259): 关注仓库里开着的 issue / PR (关掉的 webhook 已删行) 里有哪些号; 没关注仓库时交给下一层
  "vcs.items.open": async (svc, jp, next) => {
    const a = svc.of(jp.input.uid);
    const repos = await a.store.repoIndex();
    if (!repos.length) return next();
    const want = (ns: number[], have: number[]) => ns.filter((n) => have.includes(n));
    const issues = jp.input.issues.length ? repos.flatMap((m) => a.store.issues(m.repo).map((i) => i.number)) : [];
    const prs = jp.input.prs.length ? repos.flatMap((m) => a.store.prs(m.repo).map((p) => p.number)) : [];
    return { known: true, issues: want(jp.input.issues, issues), prs: want(jp.input.prs, prs) };
  },
};

/** GitHub 的 workflow_run completed (#2422): 挂着 PR 的提交跑完一个工作流就过切点 vcs.checks.event, 谁据它判验收 (代码评审插件) GitHub 插件不知道; core: 没人接。 */
export async function emitChecks(core: Core, kind: string, body: unknown, users: string[], now = Date.now()): Promise<void> {
  if (kind !== "workflow_run") return;
  const b = obj(body);
  const run = obj(b.workflow_run);
  const prs = (Array.isArray(run.pull_requests) ? run.pull_requests : []).flatMap((p) => num(obj(p).number) ?? []);
  if (s(b.action) !== "completed" || !prs.length || !s(run.head_sha)) return;
  const x = { users, repo: s(obj(b.repository).full_name), sha: s(run.head_sha), prs, conclusion: s(run.conclusion), at: now };
  await aop.run(core, "vcs.checks.event", x, async () => ({ handled: false }));
}
