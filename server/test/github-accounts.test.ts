import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { GITHUB_PLUGIN } from "@hx-aioa/protocol";
import { GITHUB_ROUTES } from "../src/github/api";
import { GithubService } from "../src/github/service";
import { memKv } from "./github-kv";
import { memSql } from "./sql";

// #200: GitHub 接入按账号独享: 主人, 子号 A, 子号 B 的关注仓库, 同步数据, KV 都分开; 定时只跑启用了且有令牌的账号
const OWNER = "u_owner";
const A = "u_aaa";
const B = "u_bbb";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function svc() {
  const sql = memSql();
  const kv = memKv();
  return { sql, kv, s: new GithubService({ TOKEN_SECRET: "s" } as never, sql, kv.storage, { sources: () => [] } as never, () => OWNER) };
}

const tables = (sql: SqlStorage, like: string) => sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ?", like).toArray().map((r) => r.name);

test("数据按账号分开: 关注列表, 仓库表, KV 键互不可见; 主人沿用原表名与键", async () => {
  const { sql, kv, s } = svc();
  await s.of(OWNER).setTracked(["o/main"]);
  await s.of(A).setTracked(["a/one"]);
  assert.deepEqual((await s.of(OWNER).repos()).repos.map((r) => r.repo), ["o/main"]);
  assert.deepEqual((await s.of(A).repos()).repos.map((r) => r.repo), ["a/one"]);
  assert.deepEqual((await s.of(B).repos()).repos, [], "B 什么都没有");
  s.of(A).store.saveMeta({ repo: "a/one", url: "u", stars: 9, openIssues: 0, updatedAt: 1 });
  assert.equal(s.of(OWNER).store.meta("a/one"), null, "A 的仓库数据不进主人的表");
  assert.ok(kv.map.has("githubPicks"), "主人的键不变");
  assert.ok(kv.map.has(`githubPicks_${A}`), "子号的键带账号后缀");
  assert.ok(tables(sql, `gh_repo_${A}`).length === 1 && tables(sql, "gh_repo").length === 1);
  assert.equal(await s.of(B).detail("a/one"), null, "B 看不到 A 关注的仓库");
});

test("定时同步: 没有令牌的账号零读写, 不建表; 有令牌的只用自己的令牌, 数据只进自己的表", async () => {
  const { sql, kv, s } = svc();
  assert.equal(await s.sync([OWNER, A, B]), null, "没人有令牌时不同步");
  assert.equal(kv.writes(), 0);
  assert.deepEqual(tables(sql, "gh_repo_%"), [], "没建任何账号的表");
  await s.secrets.put(A, "tok-a", "alice", ["repo"]);
  await s.of(A).setTracked(["a/one"]);
  const seen = new Set<string>();
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    seen.add(new Headers(init?.headers).get("Authorization") ?? "");
    const url = new URL(input);
    if (url.pathname === "/user") return Response.json({ login: "alice" });
    if (url.pathname === "/repos/a/one") return Response.json({ full_name: "a/one", html_url: "https://github.com/a/one", stargazers_count: 5 });
    if (url.pathname === "/graphql") return Response.json({ data: {} });
    return Response.json([]);
  }) as typeof fetch;
  const r = await s.sync([OWNER, A, B]);
  assert.equal(r?.repos, 1);
  assert.deepEqual([...seen], ["Bearer tok-a"], "只用 A 自己的令牌");
  assert.equal(s.of(A).store.meta("a/one")?.stars, 5);
  assert.equal(s.of(OWNER).store.meta("a/one"), null);
  assert.deepEqual(tables(sql, `gh_repo_${B}`), [], "B 仍然没有表");
});

test("webhook: 主人照旧收到就记; 子号只收自己同步到过的关注仓库", async () => {
  const { s } = svc();
  await s.of(A).setTracked(["x/y"]);
  await s.of(B).setTracked(["x/y"]);
  s.of(A).store.saveMeta({ repo: "x/y", url: "u", stars: 1, openIssues: 0, updatedAt: 1 });
  await s.apply("star", { repository: { full_name: "x/y", stargazers_count: 7 } }, [OWNER, A, B]);
  assert.equal(s.of(OWNER).store.meta("x/y")?.stars, 7);
  assert.equal(s.of(A).store.meta("x/y")?.stars, 7);
  assert.equal(s.of(B).store.meta("x/y"), null, "B 只是写了名字, 没用自己的令牌同步到过, 收不到");
  await s.apply("star", { repository: { full_name: "x/y", stargazers_count: 8 } }, [A]);
  assert.equal(s.of(OWNER).store.meta("x/y")?.stars, 7, "主人没启用就不记");
});

test("接口: 主人, 子号 A, 子号 B, 主人建的 key 各读各的", async () => {
  const { s } = svc();
  await s.of(OWNER).setTracked(["o/main"]);
  await s.of(A).setTracked(["a/one"]);
  const repos = GITHUB_ROUTES.find((r) => r.method === "GET" && r.re.test("/api/v1/github/repos"))!;
  const core = { users: { ownerId: () => OWNER }, l2a: { get: (id: string) => (id === GITHUB_PLUGIN ? s : null) }, chats: { byKey: () => null } };
  const member = (id: string) => ({ owner: false, key: { id: `m_${id}`, userId: id, scopes: [] }, member: { user: { id, role: "member" } } });
  const call = async (who: unknown) => {
    const url = new URL("https://x/api/v1/github/repos");
    const r = await repos.handler({ req: new Request(url), url, params: [], who, core } as never);
    return r.status === 200 ? ((await r.json()) as { repos: { repo: string }[] }).repos.map((x) => x.repo) : r.status;
  };
  assert.deepEqual(await call({ owner: true }), ["o/main"]);
  assert.deepEqual(await call(member(A)), ["a/one"]);
  assert.deepEqual(await call(member(B)), []);
  assert.deepEqual(await call({ owner: false, key: { id: "k1", userId: "owner", scopes: ["events:read"] } }), ["o/main"], "主人建的 key 读主人的");
  assert.equal(await call({ owner: false, key: { id: "k2", userId: "owner", scopes: [] } }), 403, "没有 events:read 的 key 不能读");
});
