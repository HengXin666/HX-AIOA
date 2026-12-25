import { GITHUB_DIRECT_PREFIX, GITHUB_DIRECT_TIMEOUT_MS, type GithubDailyResult } from "@hx-aioa/protocol";
import type { GrantAdvices } from "../ctx/grant-points";
import { hxoaNet } from "./net";
import { issueOverviewToken } from "./overview-token";
import type { HxoaHub } from "./plugin";

// hxoad 每 30 分钟拉一次 GitHub, 失败退避最长 30 分钟: 70 分钟内拉过算新鲜, 错过一轮也不误判
export const MIRROR_FRESH_MS = 70 * 60_000;
// 最小的一个直连读: 只要 syncedAt (每日动态上次拉取的时刻)
const PROBE = `${GITHUB_DIRECT_PREFIX}/daily?days=1&tz=0`;

/** 问一台 hxoad 它上次拉 GitHub 是什么时候; 连不上, 非 2xx, 没拉过都是 0。不重试。 */
async function syncedAt(base: string, token: string): Promise<number> {
  try {
    const res = await hxoaNet.fetch(base + PROBE, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(GITHUB_DIRECT_TIMEOUT_MS) });
    if (!res.ok) return 0;
    const at = ((await res.json()) as Partial<GithubDailyResult>).syncedAt;
    return typeof at === "number" ? at : 0;
  } catch {
    return 0;
  }
}

/**
 * 账号的 GitHub 直连新不新鲜 (#1405 P3): 用总览令牌 (同浏览器直连那把) 依次问这个账号交过总览公钥的 hxoad,
 * 有一台 MIRROR_FRESH_MS 内拉过就算新鲜。是 Hub 出站请求, 不读 gh_* 表, 不写库; 没有可问的主机或都不新鲜交给下一层 (core: 不新鲜)。
 */
export async function hxoadFresh(hub: HxoaHub, uid: string, now = Date.now()): Promise<number> {
  const tok = await issueOverviewToken(hub, uid, now);
  for (const h of tok.hosts) {
    const at = await syncedAt(h.base, tok.token);
    if (at && now - at < MIRROR_FRESH_MS) return at;
  }
  return 0;
}

export const MIRROR_ASPECTS: GrantAdvices<HxoaHub> = {
  "vcs.mirror.fresh": async (hub, jp, next) => {
    const at = await hxoadFresh(hub, jp.input.uid).catch(() => 0);
    return at ? { fresh: true, at } : next();
  },
};
