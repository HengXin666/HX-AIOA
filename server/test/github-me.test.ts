import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { GithubService } from "../src/github/service";
import { checkToken, GithubAuthFail } from "../src/github/profile-fetch";
import { memKv } from "./github-kv";
import { memSql } from "./sql";

const OWNER = "u-owner";
const MEMBER = "u-mem";
const TOKEN = "ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** 模拟 GitHub: /user 与 /user/repos, 记调用次数。 */
function mockGithub(status = 200) {
  let calls = 0;
  globalThis.fetch = (async (input: string) => {
    calls += 1;
    const url = new URL(input);
    if (url.pathname === "/user/repos") {
      const repos = [
        { full_name: "mem/a", html_url: "https://github.com/mem/a", stargazers_count: 3, language: "Go", pushed_at: "2026-11-28T00:00:00Z", private: false },
        { full_name: "mem/secret", html_url: "https://github.com/mem/secret", private: true },
      ];
      return new Response(JSON.stringify(repos), { status });
    }
    const body = { login: "mem", html_url: "https://github.com/mem", public_repos: 7, followers: 2, following: 1 };
    return new Response(JSON.stringify(body), { status, headers: { "X-OAuth-Scopes": "repo, read:user" } });
  }) as typeof fetch;
  return () => calls;
}

function svc(env: Record<string, string> = { TOKEN_SECRET: "s" }) {
  const sql = memSql();
  return { sql, s: new GithubService(env as never, sql, memKv().storage, { sources: () => [] } as never, () => OWNER) };
}

test("令牌加密存库, 绑定状态不回显明文, 换 secret 解不开就当没绑定", async () => {
  const { sql, s } = svc();
  const b = await s.bindToken(MEMBER, TOKEN, "mem", ["repo"]);
  assert.deepEqual({ ...b, at: 0 }, { set: true, login: "mem", scopes: ["repo"], at: 0, show: true });
  assert.ok(!JSON.stringify(b).includes(TOKEN));
  const raw = sql.exec<{ value: string }>("SELECT value FROM user_secret").toArray()[0]?.value ?? "";
  assert.ok(raw && !raw.includes(TOKEN), "库里是密文");
  assert.equal(await s.tokenOf(MEMBER), TOKEN);
  const other = new GithubService({ TOKEN_SECRET: "x" } as never, sql, memKv().storage, { sources: () => [] } as never, () => OWNER);
  assert.equal(await other.tokenOf(MEMBER), undefined);
});

test("主人没绑定用 GITHUB_TOKEN 兜底, 成员没有兜底; 解绑后回到兜底", async () => {
  const { s } = svc({ TOKEN_SECRET: "s", GITHUB_TOKEN: "env" });
  assert.equal(await s.tokenOf(OWNER), "env");
  assert.equal(await s.tokenOf(MEMBER), undefined);
  await s.bindToken(OWNER, TOKEN, "me", []);
  assert.equal(await s.tokenOf(OWNER), TOKEN);
  await s.unbind(OWNER);
  assert.equal(await s.tokenOf(OWNER), "env");
});

test("个人信息页: 只列公开仓库, 10 分钟内走缓存, 关了展示返回 null", async () => {
  const calls = mockGithub();
  const { s } = svc();
  assert.equal(await s.profile(MEMBER), null, "没绑定");
  await s.bindToken(MEMBER, TOKEN, "mem", []);
  const p = await s.profile(MEMBER, 1000);
  assert.equal(p?.login, "mem");
  assert.deepEqual(p?.repos.map((r) => r.repo), ["mem/a"]);
  assert.equal(calls(), 2);
  await s.profile(MEMBER, 2000);
  assert.equal(calls(), 2, "缓存命中");
  s.setShow(MEMBER, false);
  assert.equal(await s.profile(MEMBER, 3000), null);
});

test("校验令牌: 拿 login 与 scopes, 401 视为令牌无效", async () => {
  mockGithub();
  assert.deepEqual(await checkToken(TOKEN), { login: "mem", scopes: ["repo", "read:user"] });
  mockGithub(401);
  await assert.rejects(checkToken(TOKEN), GithubAuthFail);
});
