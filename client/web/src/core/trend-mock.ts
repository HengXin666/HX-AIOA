import { GITHUB_TREND_DAYS, GITHUB_TREND_WEEKS, type GithubTrendPoint, type GithubTrendResult } from "@hx-aioa/protocol";

// GitHub 走势假数据 (#2074): 截图看三种同步状态, &ghsync=ok (默认) | stale (停在 44 小时前) | partial (评论没拿到)
const DAY = 86_400_000;
const HOUR = 3_600_000;
const WEEK_DAYS = 7;
const STALE_HOURS = 44;
const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const point = (label: string, i: number, k: number): GithubTrendPoint => ({
  label,
  commits: k * (20 + ((i * 37) % 90)),
  prOpened: k * (8 + ((i * 11) % 30)),
  prMerged: k * (6 + ((i * 13) % 28)),
  prClosed: k * (i % 3),
  issueOpened: k * (7 + ((i * 17) % 26)),
  issueClosed: k * (5 + ((i * 19) % 24)),
  issueDropped: k * (i % 2),
  prComments: k * (10 + ((i * 23) % 40)),
  issueComments: k * (6 + ((i * 29) % 30)),
  reviews: k * (i % 5),
});

export function trendMock(mode: string | null, now = Date.now()): GithubTrendResult {
  const stale = mode === "stale";
  // 停更时最后两格没有数据
  const days = Array.from({ length: GITHUB_TREND_DAYS }, (_, i) => point(ymd(now - (GITHUB_TREND_DAYS - 1 - i) * DAY), i, stale && i >= GITHUB_TREND_DAYS - 2 ? 0 : 1));
  const weeks = Array.from({ length: GITHUB_TREND_WEEKS }, (_, i) => point(ymd(now - (GITHUB_TREND_WEEKS - 1 - i) * WEEK_DAYS * DAY), i, WEEK_DAYS));
  return {
    login: "HengXin666",
    days: { points: days, received: 120 },
    weeks: { points: weeks, received: 640 },
    created: [],
    starred: [],
    backfill: { done: true },
    syncedAt: stale ? now - STALE_HOURS * HOUR - 13 * 60_000 : now - 9 * 60_000,
    ...(mode === "partial" ? { errors: [{ part: "comments" as const, message: "Resource not accessible by personal access token" }] } : {}),
  };
}
