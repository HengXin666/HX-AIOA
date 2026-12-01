// PR 列表 / 详情 / 检查 / 评审 / 合并 / 签出 (照 t3code PullRequestsPage + PullRequestDetailPanel), 都走主机上的 gh, 限定在会话 cwd 的仓库
import { ghRun, gitBranches } from "./probe-agent-git.mjs";

const LIST_MAX = 50;
const BODY_MAX = 20_000;
const STATES = ["open", "closed", "merged", "all"];
const METHODS = ["merge", "squash", "rebase"];
const EVENTS = { approve: "--approve", comment: "--comment", request_changes: "--request-changes" };
const LIST_FIELDS = "number,title,author,headRefName,baseRefName,state,isDraft,updatedAt,url,reviewDecision,statusCheckRollup,additions,deletions";
const VIEW_FIELDS = `${LIST_FIELDS},body,mergeable,mergeStateStatus,reviews,comments,files,commits`;

const num = (p) => {
  const n = Number(p.number);
  if (!Number.isInteger(n) || n <= 0) throw new Error("需要 PR 号");
  return String(n);
};
const gh = async (cwd, args) => JSON.parse((await ghRun(cwd, args)).out || "null");

// 检查汇总: 成功 / 失败 / 进行中 / 跳过 的个数 (gh 的 statusCheckRollup 混着 CheckRun 与 StatusContext)
export function checkSummary(roll = []) {
  const s = { pass: 0, fail: 0, pending: 0, skip: 0 };
  for (const c of roll ?? []) {
    const v = String(c.conclusion || c.state || c.status || "").toUpperCase();
    if (["SUCCESS", "NEUTRAL"].includes(v)) s.pass++;
    else if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(v)) s.fail++;
    else if (v === "SKIPPED") s.skip++;
    else s.pending++;
  }
  return s;
}

const slim = (pr) => ({
  number: pr.number,
  title: pr.title,
  author: pr.author?.login ?? "",
  head: pr.headRefName,
  base: pr.baseRefName,
  state: pr.state,
  draft: Boolean(pr.isDraft),
  updated: Date.parse(pr.updatedAt) || 0,
  url: pr.url,
  review: pr.reviewDecision || "",
  checks: checkSummary(pr.statusCheckRollup),
  adds: pr.additions ?? 0,
  dels: pr.deletions ?? 0,
});

/** hx pr/*: list, view, merge, review, checkout, ready */
export async function prHx(cwd, m, p = {}) {
  switch (m) {
    case "pr/list": {
      const state = STATES.includes(p.state) ? p.state : "open";
      const args = ["pr", "list", "--state", state, "--limit", String(LIST_MAX), "--json", LIST_FIELDS];
      if (typeof p.search === "string" && p.search.trim()) args.push("--search", p.search.trim().slice(0, 200));
      return { list: ((await gh(cwd, args)) ?? []).map(slim) };
    }
    case "pr/view": {
      const pr = await gh(cwd, ["pr", "view", num(p), "--json", VIEW_FIELDS]);
      const body = String(pr.body ?? "");
      return {
        ...slim(pr),
        body: body.slice(0, BODY_MAX),
        mergeable: pr.mergeable,
        mergeState: pr.mergeStateStatus,
        runs: (pr.statusCheckRollup ?? []).map((c) => ({ name: c.name || c.context, state: String(c.conclusion || c.state || c.status || ""), url: c.detailsUrl || c.targetUrl || "" })),
        reviews: (pr.reviews ?? []).map((r) => ({ author: r.author?.login ?? "", state: r.state, body: String(r.body ?? "").slice(0, 2000), at: Date.parse(r.submittedAt) || 0 })),
        comments: (pr.comments ?? []).map((c) => ({ author: c.author?.login ?? "", body: String(c.body ?? "").slice(0, 2000), at: Date.parse(c.createdAt) || 0 })),
        files: (pr.files ?? []).map((f) => ({ path: f.path, add: f.additions, del: f.deletions })),
        commits: (pr.commits ?? []).length,
      };
    }
    case "pr/merge": {
      const method = METHODS.includes(p.method) ? p.method : "merge";
      const args = ["pr", "merge", num(p), `--${method}`];
      if (p.deleteBranch) args.push("--delete-branch");
      if (p.auto) args.push("--auto");
      return { log: (await ghRun(cwd, args)).out };
    }
    case "pr/review": {
      const flag = EVENTS[p.event];
      if (!flag) throw new Error("评审只能是 approve / comment / request_changes");
      const body = String(p.body ?? "").trim();
      if (p.event !== "approve" && !body) throw new Error("评论与要求修改要写内容");
      await ghRun(cwd, ["pr", "review", num(p), flag, ...(body ? ["--body", body.slice(0, BODY_MAX)] : [])]);
      return {};
    }
    case "pr/ready":
      await ghRun(cwd, ["pr", "ready", num(p)]);
      return {};
    case "pr/checkout":
      await ghRun(cwd, ["pr", "checkout", num(p)]);
      return gitBranches(cwd);
    default:
      throw new Error(`未知方法: ${m}`);
  }
}
