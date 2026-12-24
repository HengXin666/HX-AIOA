import { GITHUB_DIRECT_MISS_MS, GITHUB_DIRECT_TIMEOUT_MS, githubDirectPath } from "@hx-aioa/protocol";
import { api } from "./auth";
import { overviewToken, routeOrder } from "./direct-source";

// GitHub 直连 (#1354): 只读的 GitHub 数据先试 hxoad 的 /v1/github/* (总览同一把只读令牌, 每台设备每天换一次),
// 回应与 Hub 同形; hxoad 回 404 (还没这组接口) 记下几小时不再试, 连不上或没主机就读 Hub 的低频快照, 页面不会空。
const MISS_KEY = "hx.gh.direct.miss";
const LAST_KEY = "hx.gh.direct.last";

export type GhFetch = (url: string, init: RequestInit) => Promise<Response>;
export type GhDeps = { fetch: GhFetch; hub: <T>(path: string) => Promise<T>; token: typeof overviewToken; now: number };
const live = (): GhDeps => ({ fetch: (u, i) => fetch(u, i), hub: api, token: overviewToken, now: Date.now() });

const missed = (now: number) => Number(localStorage.getItem(MISS_KEY) ?? 0) > now;

/** 先直连, 不行读 Hub; via 给单测看走了哪条。 */
export async function ghRead<T>(path: string, d: GhDeps = live()): Promise<{ data: T; via: "direct" | "hub" }> {
  const sub = githubDirectPath(path);
  if (sub && !missed(d.now)) {
    const hit = await direct<T>(sub, d).catch(() => null);
    if (hit) return { data: hit, via: "direct" };
  }
  return { data: await d.hub<T>(path), via: "hub" };
}

/** 换掉 api<T>(path) 用: 只读 GitHub 数据。 */
export const ghApi = async <T>(path: string): Promise<T> => (await ghRead<T>(path)).data;

async function direct<T>(sub: string, d: GhDeps): Promise<T | null> {
  const tok = await d.token();
  if (!tok.hosts.length) return null;
  let miss = 0;
  for (const h of routeOrder(tok.hosts, localStorage.getItem(LAST_KEY))) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), GITHUB_DIRECT_TIMEOUT_MS);
    try {
      const res = await d.fetch(h.base + sub, { headers: { Authorization: `Bearer ${tok.token}` }, signal: ctl.signal, cache: "no-store" });
      if (res.status === 404) {
        miss += 1;
        continue;
      }
      if (!res.ok) continue;
      localStorage.setItem(LAST_KEY, h.conn);
      return (await res.json()) as T;
    } catch {
      // 这台连不上, 换下一台
    } finally {
      clearTimeout(t);
    }
  }
  if (miss === tok.hosts.length) localStorage.setItem(MISS_KEY, String(d.now + GITHUB_DIRECT_MISS_MS));
  return null;
}
