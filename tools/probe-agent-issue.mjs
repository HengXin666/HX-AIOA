// Issue 列表 / 详情 / 评论 / 改状态 / 改标签与指派 / 新建 (照 t3code IssuesPage + IssueDetailPanel), 都走主机上的 gh, 限定在项目目录的仓库
import fs from "node:fs";
import path from "node:path";
import { ghRun } from "./probe-agent-git.mjs";

const LIST_MAX = 60;
const BODY_MAX = 20_000;
const COMMENT_MAX = 4000;
const TITLE_MAX = 256;
const SEARCH_MAX = 200;
const NAMES_MAX = 20;
const STATES = ["open", "closed", "all"];
const INVOLVE = { assigned: "--assignee", authored: "--author", mentioned: "--mention" };
const SORTS = ["updated", "created"];
const REASONS = { completed: "completed", not_planned: "not planned" };
const ME = "@me";
const LIST_FIELDS = "number,title,author,state,stateReason,labels,assignees,comments,updatedAt,createdAt,url";
const VIEW_FIELDS = `${LIST_FIELDS},body,milestone`;

const num = (p) => {
  const n = Number(p.number);
  if (!Number.isInteger(n) || n <= 0) throw new Error("需要 issue 号");
  return String(n);
};
const gh = async (cwd, args) => JSON.parse((await ghRun(cwd, args)).out || "null");
// 标签名 / 用户名: 不许以 - 开头 (免得当成参数), 不许带逗号 (gh 用逗号分隔)
const names = (v) => {
  const list = (Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean).slice(0, NAMES_MAX);
  for (const n of list) if (n.startsWith("-") || n.includes(",")) throw new Error(`名字不对: ${n}`);
  return list;
};

// 项目目录: 会话的 cwd, 或页面选的目录 (要是已有目录)
export function issueCwd(p, sessCwd) {
  const cwd = sessCwd ?? String(p.cwd ?? "");
  if (!cwd || !path.isAbsolute(cwd) || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error("需要项目目录");
  return cwd;
}

const state = (i) => ({ open: i.state === "OPEN", reason: i.state === "OPEN" ? "" : String(i.stateReason || "COMPLETED").toLowerCase() });
const label = (l) => ({ name: l.name, color: /^[0-9a-f]{6}$/i.test(l.color ?? "") ? l.color.toLowerCase() : "", desc: l.description ?? "" });
const slim = (i) => ({
  number: i.number,
  title: i.title,
  author: i.author?.login ?? "",
  ...state(i),
  labels: (i.labels ?? []).map(label),
  assignees: (i.assignees ?? []).map((a) => a.login),
  comments: Array.isArray(i.comments) ? i.comments.length : Number(i.comments?.totalCount ?? 0),
  updated: Date.parse(i.updatedAt) || 0,
  created: Date.parse(i.createdAt) || 0,
  url: i.url,
});

// 列表参数 -> gh 参数 (导出给 e2e 校验)
export function listArgs(p = {}) {
  const st = STATES.includes(p.state) ? p.state : "open";
  const args = ["issue", "list", "--state", st, "--limit", String(LIST_MAX), "--json", LIST_FIELDS];
  const flag = INVOLVE[p.involve];
  if (flag) args.push(flag, ME);
  for (const l of names(p.labels)) args.push("--label", l);
  const q = typeof p.search === "string" ? p.search.trim().slice(0, SEARCH_MAX) : "";
  const sort = SORTS.includes(p.sort) ? p.sort : "updated";
  args.push("--search", `${q ? `${q} ` : ""}sort:${sort}-desc`);
  return args;
}

/** hx issue/*: repo, list, view, comment, state, edit, create, labels, people */
export async function issueHx(cwd, m, p = {}) {
  switch (m) {
    case "issue/repo": {
      const r = await gh(cwd, ["repo", "view", "--json", "nameWithOwner,url,hasIssuesEnabled"]);
      return { repo: r.nameWithOwner, url: r.url, enabled: r.hasIssuesEnabled !== false };
    }
    case "issue/list":
      return { list: ((await gh(cwd, listArgs(p))) ?? []).map(slim) };
    case "issue/view": {
      const i = await gh(cwd, ["issue", "view", num(p), "--json", VIEW_FIELDS]);
      return {
        ...slim(i),
        body: String(i.body ?? "").slice(0, BODY_MAX),
        milestone: i.milestone?.title ?? "",
        thread: (i.comments ?? []).map((c) => ({ author: c.author?.login ?? "", body: String(c.body ?? "").slice(0, COMMENT_MAX), at: Date.parse(c.createdAt) || 0 })),
      };
    }
    case "issue/comment": {
      const body = String(p.body ?? "").trim();
      if (!body) throw new Error("评论不能为空");
      await ghRun(cwd, ["issue", "comment", num(p), "--body", body.slice(0, BODY_MAX)]);
      return {};
    }
    case "issue/state": {
      if (p.open) await ghRun(cwd, ["issue", "reopen", num(p)]);
      else await ghRun(cwd, ["issue", "close", num(p), "--reason", REASONS[p.reason] ?? REASONS.completed]);
      return {};
    }
    case "issue/edit": {
      const args = ["issue", "edit", num(p)];
      if (typeof p.title === "string") {
        const t = p.title.trim();
        if (!t) throw new Error("标题不能为空");
        args.push("--title", t.slice(0, TITLE_MAX));
      }
      const pairs = [["addLabels", "--add-label"], ["removeLabels", "--remove-label"], ["addAssignees", "--add-assignee"], ["removeAssignees", "--remove-assignee"]];
      for (const [k, flag] of pairs) {
        const list = names(p[k]);
        if (list.length) args.push(flag, list.join(","));
      }
      if (args.length === 3) return {};
      await ghRun(cwd, args);
      return {};
    }
    case "issue/create": {
      const t = String(p.title ?? "").trim();
      if (!t) throw new Error("标题不能为空");
      const out = (await ghRun(cwd, ["issue", "create", "--title", t.slice(0, TITLE_MAX), "--body", String(p.body ?? "").slice(0, BODY_MAX)])).out;
      const n = Number(out.match(/\/issues\/(\d+)/)?.[1]);
      return { url: out.split("\n").pop(), number: Number.isInteger(n) ? n : 0 };
    }
    case "issue/labels":
      return { labels: ((await gh(cwd, ["label", "list", "--limit", "100", "--json", "name,color,description"])) ?? []).map(label) };
    case "issue/people":
      return { people: ((await gh(cwd, ["api", "repos/{owner}/{repo}/assignees?per_page=100"])) ?? []).map((u) => u.login) };
    default:
      throw new Error(`未知方法: ${m}`);
  }
}
