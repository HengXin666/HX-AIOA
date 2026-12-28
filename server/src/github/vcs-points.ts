import { type GithubTrendError, type GithubTrendSync, githubTrendSync, githubTrendSyncLabel } from "@hx-aioa/protocol";
import { s } from "../adapters/types";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { prEvent, type GrantAdvices, type GrantPoints } from "../ctx/grant-points";
import { num, obj } from "./map";
import type { BindingStep, DeployFact } from "../topic/binding-store";
import { notifyBindings } from "../topic/binding-notify";
import type { GithubService } from "./service";

type PrIn = GrantPoints["vcs.pr.event"]["in"];
const TREND_SYNC = "github.trend.sync";

// GitHub 插件自己的切点 (契约登记在协议 AOP_POINTS): 走势快照新不新鲜 (#2074), tz 为看的人的时区, label 按它写时刻
export type GithubPoints = {
  "github.trend.sync": { in: { uid: string; syncedAt?: number; errors?: GithubTrendError[]; now: number; tz: string }; out: GithubTrendSync & { label: string } };
};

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
const OPENED = new Set(["opened", "reopened", "edited", "ready_for_review"]);

/** GitHub 的 pull_request webhook 换成切点 vcs.pr.event 的入参: 合入, 打开 (含改了正文), 没合就关; 其余动作不过切点。 */
export function prInput(kind: string, body: unknown, users: string[], now: number): PrIn | null {
  if (kind !== "pull_request") return null;
  const b = obj(body);
  const pr = obj(b.pull_request);
  const action = s(b.action);
  const act = action === "closed" ? (pr.merged === true ? "merged" : "closed") : OPENED.has(action) ? "opened" : null;
  const number = num(pr.number) ?? 0;
  if (!act || !number) return null;
  return { users, repo: s(obj(b.repository).full_name), action: act, number, url: s(pr.html_url), title: s(pr.title), body: s(pr.body), branch: s(obj(pr.head).ref), at: now };
}

/** webhook 落进 GitHub 页面之后, PR 事件过切点 vcs.pr.event (#612 P11): 谁接 (如工作区映射的进度卡) GitHub 插件不知道。 */
export async function emitPr(core: Core, kind: string, body: unknown, users: string[], now = Date.now()): Promise<void> {
  const x = prInput(kind, body, users, now);
  if (!x) return;
  await prEvent(core, x);
  const steps: BindingStep[] = [];
  core.chats.bindings.applyPr(x, steps);
  await notifyBindings(core, steps);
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
