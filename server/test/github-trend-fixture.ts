import type { TrendRow } from "../src/github/trend-fetch";

// 测试用: 约 5,000 行走势, 均匀铺在 15 周里 (98 + 7 天), 外加新建仓库与 star 各 20 条
const DAY = 24 * 3600_000;
const SPAN = 105 * DAY;
export const FX_TREND_ROWS = 4960;
const KEPT_EACH = 20;
const KINDS = ["cmt", "pr", "issue", "review", "commit"] as const;

const day = (ts: number) => new Date(ts).toISOString().slice(0, 10);

export function trendFixture(now: number): TrendRow[] {
  const rows: TrendRow[] = [];
  for (let i = 0; i < FX_TREND_ROWS; i++) {
    const ts = now - 60_000 - Math.floor((i * (SPAN - 2 * DAY)) / FX_TREND_ROWS);
    const kind = KINDS[i % KINDS.length]!;
    const repo = `o/r${i % 7}`;
    const body: Record<string, unknown> =
      kind === "commit" ? { repo, day: day(ts), n: (i % 9) + 1 }
      : kind === "cmt" ? { repo, url: `https://github.com/${repo}/issues/${i}#c`, ...(i % 2 ? { pr: i % 50 } : {}) }
      : kind === "review" ? { repo, url: `https://github.com/${repo}/pull/${i}#r` }
      : { repo, url: `https://github.com/${repo}/${kind}/${i}`, t: `标题 ${i} 修一下走势的某个问题`, c: ts - DAY, cm: i % 5, ...(i % 3 ? { x: ts } : {}), ...(kind === "pr" && i % 2 ? { m: ts } : {}) };
    // 提交按 (仓库, 日期) 一行, 同一天同仓库的 k 会撞; 加序号保证 5,000 行都独立
    rows.push({ k: kind === "commit" ? `c:${repo}:${day(ts)}:${i}` : `${kind}_${i}`, kind, ts, body });
  }
  for (let i = 0; i < KEPT_EACH; i++) {
    rows.push({ k: `me/new${i}`, kind: "repo", ts: now - i * 9 * DAY, body: { repo: `me/new${i}`, url: `https://github.com/me/new${i}`, d: "一个新仓库" } });
    rows.push({ k: `x/star${i}`, kind: "star", ts: now - i * 3 * DAY, body: { repo: `x/star${i}`, url: `https://github.com/x/star${i}`, s: i * 11 } });
  }
  return rows;
}

/** 一轮 "到点" 同步那一页: 最近 300 行 + 全部新建仓库 / star, 其中 changed 行内容改了。 */
export function trendPage(all: TrendRow[], changed: number): TrendRow[] {
  const recent = all.filter((r) => r.kind !== "repo" && r.kind !== "star").slice(0, 300);
  const kept = all.filter((r) => r.kind === "repo" || r.kind === "star");
  return [...recent.map((r, i) => (i < changed ? { ...r, body: { ...r.body, cm: 99 } } : r)), ...kept];
}
