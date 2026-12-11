import {
  PATH_GH,
  PATH_GH_AGENT,
  PATH_GH_COMMENTS,
  PATH_GH_DEVICE,
  PATH_GH_DEVICE_POLL,
  PATH_GH_ISSUE,
  PATH_GH_ISSUES,
  PATH_GH_REPOS,
  PATH_GH_RULES,
  PATH_GH_SUB,
  PATH_GH_TOKEN,
  parseGhIssueInput,
  parseGhIssuePatch,
  parseGhRules,
  type GhIssue,
  type GhStatus,
} from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, DELETE, ERR_FORBIDDEN, GET, PATCH, POST, PUT } from "../constants";
import { type Core, type ReqCtx, ROOM, type Route, route } from "../core";
import { ApiFail, fail, json, readJson } from "../http";
import { canWriteTodos, syncTodos } from "../plugins/api-todos";
import { ghFor, ghOf } from "./gate";
import { personOf } from "../plugins/who";
import { syncTodoIssues } from "./todo-sync";
import { todoSvc } from "../plugins/todo-svc";

const p = (c: ReqCtx, i: number) => decodeURIComponent(c.params[i] ?? "");
const repoOf = (c: ReqCtx) => `${p(c, 0)}/${p(c, 1)}`;
const numOf = (c: ReqCtx) => {
  const n = Number(p(c, 2));
  if (!Number.isInteger(n) || n <= 0) throw new ApiFail(400, "bad_request", "issue 号不对");
  return n;
};
const ISSUE_LIMIT = 50;

type RawIssue = { id: number; number: number; title: string; state: string; html_url: string; comments: number; updated_at: string; pull_request?: unknown };
const issueOf = (repo: string, r: RawIssue): GhIssue => ({
  repo,
  number: r.number,
  title: r.title,
  state: r.state === "closed" ? "closed" : "open",
  url: r.html_url,
  comments: r.comments,
  updated: Date.parse(r.updated_at),
});

function status(c: ReqCtx): Response {
  const g = ghFor(c.core, c.who);
  const auth = g.auth();
  const body: GhStatus = { rules: g.store.rules(), device: ghOf(c.core).deviceOk, agents: g.agents(c.core), ops: g.store.ops(), ...(auth ? { auth } : {}) };
  return json(body);
}

async function putToken(c: ReqCtx): Promise<Response> {
  const b = (await readJson(c.req)) as { token?: unknown } | undefined;
  if (typeof b?.token !== "string" || b.token.length < 20) return fail(400, "需要 { \"token\": \"github_pat_...\" }");
  return json({ auth: await ghFor(c.core, c.who).setPat(b.token.trim()) });
}

function delToken(c: ReqCtx): Response {
  ghFor(c.core, c.who).revoke();
  return json({ ok: true });
}

async function device(c: ReqCtx): Promise<Response> {
  return json(await ghFor(c.core, c.who).startDevice());
}

async function poll(c: ReqCtx): Promise<Response> {
  return json(await ghFor(c.core, c.who).pollDevice(p(c, 0)));
}

async function repos(c: ReqCtx): Promise<Response> {
  return json({ repos: await ghFor(c.core, c.who).repos(c.url.searchParams.get("fresh") === "1"), rules: ghFor(c.core, c.who).store.rules() });
}

async function rules(c: ReqCtx): Promise<Response> {
  const r = parseGhRules(await readJson(c.req));
  if (typeof r === "string") return fail(400, r);
  ghFor(c.core, c.who).store.setRules(r);
  return json({ rules: r });
}

async function grant(c: ReqCtx): Promise<Response> {
  const b = (await readJson(c.req)) as { allowed?: unknown } | undefined;
  if (typeof b?.allowed !== "boolean") return fail(400, "需要 { \"allowed\": true | false }");
  ghFor(c.core, c.who).store.setGrant(p(c, 0), b.allowed);
  return json({ agents: ghFor(c.core, c.who).agents(c.core) });
}

// 账号本人与它的 Agent 共用的 issue 代理: 先查权限和仓库范围, 再用这个账号的令牌调 GitHub, 每次都记一笔
async function guard(c: ReqCtx): Promise<{ repo: string }> {
  if (!ghFor(c.core, c.who).canUse(c.core, c.who)) throw new ApiFail(403, CODE_FORBIDDEN, "这个 Agent 没有 GitHub 权限, 请在 GitHub 授权插件里打开");
  const repo = repoOf(c);
  await ghFor(c.core, c.who).ensureRepo(repo);
  return { repo };
}

async function run<T>(c: ReqCtx, repo: string, op: string, issue: number | undefined, fn: () => Promise<T>): Promise<T> {
  try {
    const out = await fn();
    ghFor(c.core, c.who).log(c.core, c.who, { op, repo, ok: true, ...(issue ? { issue } : {}) });
    return out;
  } catch (e) {
    ghFor(c.core, c.who).log(c.core, c.who, { op, repo, ok: false, note: e instanceof Error ? e.message.slice(0, 120) : String(e), ...(issue ? { issue } : {}) });
    throw e;
  }
}

async function listIssues(c: ReqCtx): Promise<Response> {
  const { repo } = await guard(c);
  const state = c.url.searchParams.get("state") === "closed" ? "closed" : c.url.searchParams.get("state") === "all" ? "all" : "open";
  const body = (await ghFor(c.core, c.who).call(`/repos/${repo}/issues?state=${state}&per_page=${ISSUE_LIMIT}`)).body as RawIssue[];
  return json({ issues: body.filter((r) => !r.pull_request).map((r) => issueOf(repo, r)) });
}

async function getIssue(c: ReqCtx): Promise<Response> {
  const { repo } = await guard(c);
  const r = (await ghFor(c.core, c.who).call(`/repos/${repo}/issues/${numOf(c)}`)).body as RawIssue & { body?: string };
  return json({ issue: issueOf(repo, r), body: r.body ?? "" });
}

async function linkTodo(core: Core, c: ReqCtx, todo: { channel: string; id: string }, repo: string, n: number): Promise<void> {
  if (!canWriteTodos(core, c.who, todo.channel)) return;
  const out = todoSvc(core).todos.upsert(todo.channel, [{ id: todo.id, repo, issue: n }]);
  if (typeof out !== "string" && out.rev) syncTodos(core, todo.channel, out.rev);
}

async function createIssue(c: ReqCtx): Promise<Response> {
  const input = parseGhIssueInput(await readJson(c.req));
  if (typeof input === "string") return fail(400, input);
  const { repo } = await guard(c);
  const r = await run(c, repo, "建 issue", undefined, async () => {
    const created = (await ghFor(c.core, c.who).call(`/repos/${repo}/issues`, { method: POST, body: { title: input.title, body: input.body ?? "", ...(input.labels ? { labels: input.labels } : {}) } })).body as RawIssue;
    if (input.parent) await ghFor(c.core, c.who).call(`/repos/${repo}/issues/${input.parent}/sub_issues`, { method: POST, body: { sub_issue_id: created.id } });
    return created;
  });
  if (input.todo) await linkTodo(c.core, c, input.todo, repo, r.number);
  return json({ issue: issueOf(repo, r) });
}

async function patchIssue(c: ReqCtx): Promise<Response> {
  const patch = parseGhIssuePatch(await readJson(c.req));
  if (typeof patch === "string") return fail(400, patch);
  const { repo } = await guard(c);
  const n = numOf(c);
  const op = patch.state === "closed" ? "关 issue" : patch.state === "open" ? "重开 issue" : "改 issue";
  const r = await run(c, repo, op, n, async () => (await ghFor(c.core, c.who).call(`/repos/${repo}/issues/${n}`, { method: PATCH, body: patch })).body as RawIssue);
  if (patch.state) await syncTodoIssues(c.core, new Set([`${repo.toLowerCase()}#${n}`]), ghFor(c.core, c.who).uid).catch(() => 0);
  return json({ issue: issueOf(repo, r) });
}

async function comment(c: ReqCtx): Promise<Response> {
  const b = (await readJson(c.req)) as { body?: unknown } | undefined;
  if (typeof b?.body !== "string" || !b.body.trim()) return fail(400, "需要 { \"body\": \"评论\" }");
  const { repo } = await guard(c);
  const n = numOf(c);
  await run(c, repo, "评论 issue", n, () => ghFor(c.core, c.who).call(`/repos/${repo}/issues/${n}/comments`, { method: POST, body: { body: b.body } }));
  await syncTodoIssues(c.core, new Set([`${repo.toLowerCase()}#${n}`]), ghFor(c.core, c.who).uid).catch(() => 0);
  return json({ ok: true });
}

async function addSub(c: ReqCtx): Promise<Response> {
  const b = (await readJson(c.req)) as { issue?: unknown } | undefined;
  if (!(typeof b?.issue === "number" && Number.isInteger(b.issue) && b.issue > 0)) return fail(400, "需要 { \"issue\": 子 issue 号 }");
  const { repo } = await guard(c);
  const n = numOf(c);
  await run(c, repo, `挂子 issue #${b.issue}`, n, async () => {
    const child = (await ghFor(c.core, c.who).call(`/repos/${repo}/issues/${b.issue}`)).body as RawIssue;
    return ghFor(c.core, c.who).call(`/repos/${repo}/issues/${n}/sub_issues`, { method: POST, body: { sub_issue_id: child.id } });
  });
  return json({ ok: true });
}

// 外部接入 key 不能碰; 其余 (账号本人, 它的云 Agent) 由 guard 判
function room(handler: (c: ReqCtx) => Promise<Response>) {
  return (c: ReqCtx) => (c.who.owner || c.who.member || !c.who.key.ext ? handler(c) : fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN));
}

// 授权配置 (#200): 每个账号 (主人与子号) 配自己的, key 不能配
function self(handler: (c: ReqCtx) => Promise<Response> | Response) {
  return (c: ReqCtx) => (personOf(c.core, c.who) ? handler(c) : fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN));
}

export const GH_ROUTES: Route[] = [
  route(GET, PATH_GH, ROOM, self(status)),
  route(PUT, PATH_GH_TOKEN, ROOM, self(putToken)),
  route(DELETE, PATH_GH_TOKEN, ROOM, self(delToken)),
  route(POST, PATH_GH_DEVICE, ROOM, self(device)),
  route(POST, PATH_GH_DEVICE_POLL, ROOM, self(poll)),
  route(GET, PATH_GH_REPOS, ROOM, self(repos)),
  route(PUT, PATH_GH_RULES, ROOM, self(rules)),
  route(PUT, PATH_GH_AGENT, ROOM, self(grant)),
  route(GET, PATH_GH_ISSUES, ROOM, room(listIssues)),
  route(POST, PATH_GH_ISSUES, ROOM, room(createIssue)),
  route(GET, PATH_GH_ISSUE, ROOM, room(getIssue)),
  route(PATCH, PATH_GH_ISSUE, ROOM, room(patchIssue)),
  route(POST, PATH_GH_COMMENTS, ROOM, room(comment)),
  route(POST, PATH_GH_SUB, ROOM, room(addSub)),
];
