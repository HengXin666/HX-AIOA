import type { GithubProfile, GithubProfileRepo } from "@hx-aioa/protocol";
import { s } from "../adapters/types";
import { GITHUB_API, GITHUB_USER_AGENT } from "../constants";
import { obj } from "./map";
import { githubNet } from "./net";

// 个人信息页只展示最近推送的几个公开仓库
const PROFILE_REPOS = 6;
const SCOPES_HEADER = "X-OAuth-Scopes";

export class GithubAuthFail extends Error {}

function headers(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": GITHUB_USER_AGENT, "X-GitHub-Api-Version": "2022-11-28" };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const opt = (v: unknown) => s(v) || undefined;

/** 绑定前校验一次: 401 视为令牌无效, 其余失败照常抛。细粒度令牌没有 scopes 头, 返回空数组。 */
export async function checkToken(token: string): Promise<{ login: string; scopes: string[] }> {
  const res = await githubNet.fetch(`${GITHUB_API}/user`, { headers: headers(token) });
  if (res.status === 401 || res.status === 403) throw new GithubAuthFail(`GitHub 拒绝了这个令牌 (${res.status})`);
  if (!res.ok) throw new Error(`GitHub ${res.status} /user`);
  const login = s(obj(await res.json()).login);
  if (!login) throw new Error("GitHub /user 没有返回 login");
  const scopes = (res.headers.get(SCOPES_HEADER) ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return { login, scopes };
}

function repoOf(raw: unknown): GithubProfileRepo | null {
  const r = obj(raw);
  const repo = s(r.full_name);
  if (!repo || r.private === true) return null;
  return { repo, url: s(r.html_url), description: opt(r.description), stars: num(r.stargazers_count), language: opt(r.language), pushed: Date.parse(s(r.pushed_at)) || 0 };
}

/** 个人信息页的 GitHub 摘要: 资料 + 最近推送的公开仓库, 共 2 次调用。 */
export async function fetchProfile(token: string): Promise<GithubProfile> {
  const [u, list] = await Promise.all(
    [`${GITHUB_API}/user`, `${GITHUB_API}/user/repos?per_page=${PROFILE_REPOS * 2}&sort=pushed&affiliation=owner`].map(async (url) => {
      const res = await githubNet.fetch(url, { headers: headers(token) });
      if (!res.ok) throw new Error(`GitHub ${res.status} ${url.slice(GITHUB_API.length)}`);
      return res.json() as Promise<unknown>;
    }),
  );
  const me = obj(u);
  const repos = (Array.isArray(list) ? list : []).map(repoOf).filter((r): r is GithubProfileRepo => !!r).slice(0, PROFILE_REPOS);
  return {
    login: s(me.login),
    url: s(me.html_url),
    avatar: opt(me.avatar_url),
    name: opt(me.name),
    bio: opt(me.bio),
    publicRepos: num(me.public_repos),
    followers: num(me.followers),
    following: num(me.following),
    repos,
  };
}
