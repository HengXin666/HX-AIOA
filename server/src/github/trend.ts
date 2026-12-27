import type { GithubFootprint, GithubTrendError, GithubTrendPart, GithubTrendPoint, GithubTrendSeries } from "@hx-aioa/protocol";
import { GITHUB_TREND_DAYS, GITHUB_TREND_WEEKS } from "@hx-aioa/protocol";
import { lastDates } from "./heatmap";
import { type TrendFetcher, type TrendKind, type TrendPage, type TrendReply, type TrendRow, fetchTrend, parseTrend, partsOf, replyOf } from "./trend-fetch";
import { TREND_HORIZON_MS, TREND_KEEP_MS, type TrendStore } from "./trend-store";

export { TREND_HORIZON_MS, TREND_KEEP_MS, TrendStore } from "./trend-store";

const DAY_MS = 24 * 3600_000;
const WEEK = 7;
const KEEP_MS = TREND_KEEP_MS;

// ia / pa: 贡献集合里我开的 Issue / PR 往前翻的游标; 旧状态没有 iDone / pDone, 读到 undefined 就当没翻完 (#145)
// errs (#2074): 上一次拉取里没拿到的部分, 全拿到时不写; 整轮失败时也记 (at 不动)
// v / backTo (#2074): 断档补齐, v 不等于 TREND_STATE_V 的旧状态补一次; backTo 是这轮重翻到哪 (翻过它就算翻完)
export type TrendState = { at?: number; before?: string; cmtDone: boolean; ia?: string; pa?: string; iDone?: boolean; pDone?: boolean; errs?: GithubTrendError[]; v?: number; backTo?: number };
export const TREND_STATE_V = 1;
// 离上次拉超过这么久, 最近 50 条 Issue / PR 与最近 100 条评论可能盖不住中间, 要往回重翻
export const TREND_GAP_MS = 6 * 3600_000;
// 修好之前停更的旧状态不知道停在哪, 往回补这么多天
const TREND_REFILL_MS = 7 * DAY_MS;
export const emptyTrend = (): TrendState => ({ cmtDone: false });

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

// 每次整份重拿的足迹: 哪一部分 → 哪种行; 这部分没拿到时不按 "这次没出现" 删
const WHOLE: [GithubTrendPart, TrendKind][] = [["created", "repo"], ["starred", "star"]];

/**
 * 同步一轮: 第一页带全部 (提交, 评审, 新建仓库, star, 最近评论, 我开的 Issue / PR), 之后几页只往前翻
 * 更早的评论与我开的 Issue / PR, 直到翻完或用完 pages。state 原地更新; 返回写入行数。
 * 部分失败 (#2074): 拿到的照写, 没拿到的部分记进 state.errs, 它的游标不动, 不再往下翻; 第一页一点数据都没有才抛。
 */
export async function trendStep(store: TrendStore, token: string, state: TrendState, now: number, pages: number, fetcher: TrendFetcher = fetchTrend): Promise<number> {
  refill(state, now);
  let wrote = 0;
  const errs: GithubTrendError[] = [];
  for (let i = 0; i < Math.max(1, pages); i++) {
    const full = i === 0;
    const older = !state.cmtDone && Boolean(state.before);
    const bi = !state.iDone;
    const bp = !state.pDone;
    if (!full && !older && !bi && !bp) break;
    // to 放到明天: 今天的提交在 GitHub 那边记在 "今天 (提交者本地日期) 太平洋零点", 可能晚于现在
    // 贡献集合只拉保留期内的: 拉一年的话一大半是马上要删的旧提交 (#145)
    const vars = { from: iso(now - KEEP_MS), to: iso(now + DAY_MS), full, older, ...(older ? { before: state.before } : {}), back: bi || bp, bi, bp, ...(bi && state.ia ? { ia: state.ia } : {}), ...(bp && state.pa ? { pa: state.pa } : {}) };
    let reply: TrendReply;
    try {
      reply = replyOf(await fetcher(token, vars), vars);
    } catch (e) {
      // 第一页整个失败照旧抛; 之后的页失败, 前面拿到的留着, 这一页要的部分记错
      if (full) throw e;
      errs.push(...partsOf(vars).map((part) => ({ part, message: e instanceof Error ? e.message : String(e) })));
      break;
    }
    const failed = new Set(reply.errors.map((e) => e.part));
    const page: TrendPage = parseTrend(reply.data, full);
    wrote += await store.put(page.rows, full ? WHOLE.filter(([p]) => !failed.has(p)).map(([, k]) => k) : false, now);
    advance(state, page, now, failed);
    if (failed.size) {
      errs.push(...reply.errors);
      break;
    }
  }
  state.at = now;
  if (errs.length) state.errs = errs;
  else delete state.errs;
  return wrote;
}

/** 要不要断档补齐: 旧状态 (没有 v) 或离上次超过 TREND_GAP_MS; 从没拉过的走首次回补, 不算。 */
export const needsRefill = (st: TrendState, now: number): boolean => Boolean(st.at) && (st.v !== TREND_STATE_V || now - (st.at ?? 0) > TREND_GAP_MS);

/** 断档补齐 (#2074): 我开的 Issue / PR 与评论从最新一页重翻, 翻到上次之前一天 (旧状态往回 TREND_REFILL_MS) 为止。 */
function refill(state: TrendState, now: number): void {
  if (!needsRefill(state, now)) {
    state.v = TREND_STATE_V;
    return;
  }
  const last = state.v === TREND_STATE_V ? (state.at ?? now) : now - TREND_REFILL_MS;
  Object.assign(state, { v: TREND_STATE_V, backTo: last - DAY_MS, iDone: false, pDone: false, cmtDone: false });
  delete state.ia;
  delete state.pa;
  delete state.before;
}

// 往回翻到哪算完: 断档补齐时是 backTo, 平时是保留期 HORIZON
const floorOf = (state: TrendState, now: number) => state.backTo ?? now - TREND_HORIZON_MS;

function advance(state: TrendState, page: TrendPage, now: number, failed: Set<GithubTrendPart>): void {
  advanceBack(state, page, now, failed);
  const c = page.cmt;
  if (c && !state.cmtDone && !failed.has("comments")) {
    if (c.before) state.before = c.before;
    if (!c.more || (c.oldest !== undefined && c.oldest < floorOf(state, now))) state.cmtDone = true;
  }
  if (state.backTo !== undefined && trendDone(state)) delete state.backTo;
}

/** 贡献集合往前翻: 没有游标时从最新一页起, 到底或翻过 HORIZON 就停; 没拿到的部分不动。 */
function advanceBack(state: TrendState, page: TrendPage, now: number, failed: Set<GithubTrendPart>): void {
  const step = (b: TrendPage["ic"], done: boolean | undefined, set: (after: string | undefined, done: boolean) => void) => {
    if (!b || done) return;
    set(b.after, !b.more || !b.after || (b.oldest !== undefined && b.oldest < floorOf(state, now)));
  };
  if (!failed.has("issues")) step(page.ic, state.iDone, (a, d) => ((state.ia = a ?? state.ia), (state.iDone = d)));
  if (!failed.has("prs")) step(page.pc, state.pDone, (a, d) => ((state.pa = a ?? state.pa), (state.pDone = d)));
}

/** 历史是否补完: 评论与我开的 Issue / PR 都翻到底。 */
export const trendDone = (st: TrendState | undefined): boolean => Boolean(st?.cmtDone && st.iDone && st.pDone);

const FIELDS = ["commits", "prOpened", "prMerged", "prClosed", "issueOpened", "issueClosed", "issueDropped", "prComments", "issueComments", "reviews"] as const;
type Field = (typeof FIELDS)[number];

const zero = (label: string): GithubTrendPoint => ({ label, commits: 0, prOpened: 0, prMerged: 0, prClosed: 0, issueOpened: 0, issueClosed: 0, issueDropped: 0, prComments: 0, issueComments: 0, reviews: 0 });

/** 一行拆成 (日期, 字段, 数): 提交直接用 GitHub 给的日期, 其余按 labelOf 换成本地日期。 */
export function eventsOf(r: TrendRow, labelOf: (ts: number) => string): [string, Field, number][] {
  const b = r.body;
  const t = (v: unknown) => (typeof v === "number" && v > 0 ? labelOf(v) : "");
  const out: [string, Field, number][] = [];
  const add = (d: string, f: Field, n = 1) => d && out.push([d, f, n]);
  switch (r.kind) {
    case "commit":
      add(String(b.day ?? ""), "commits", Number(b.n) || 0);
      break;
    case "issue":
      add(t(b.c), "issueOpened");
      add(t(b.x), b.no ? "issueDropped" : "issueClosed");
      break;
    case "pr":
      add(t(b.c), "prOpened");
      if (b.m) add(t(b.m), "prMerged");
      else add(t(b.x), "prClosed");
      break;
    case "cmt":
      add(labelOf(r.ts), b.pr ? "prComments" : "issueComments");
      break;
    case "review":
      add(labelOf(r.ts), "reviews");
      break;
  }
  return out;
}

/** 把行按 slot (日期 → 第几格, 不在范围内为 -1) 累加; received 是范围内新开的 Issue / PR 收到的评论总数。 */
export function seriesOf(rows: TrendRow[], labels: string[], slot: (date: string) => number, labelOf: (ts: number) => string): GithubTrendSeries {
  const points = labels.map(zero);
  let received = 0;
  for (const r of rows) {
    for (const [d, f, n] of eventsOf(r, labelOf)) {
      const p = points[slot(d)];
      if (p) p[f] += n;
    }
    if ((r.kind === "issue" || r.kind === "pr") && slot(labelOf(Number(r.body.c))) >= 0) received += Number(r.body.cm) || 0;
  }
  return { points, received };
}

const dayNo = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

/** 最近 14 天 (按天) 与最近 12 周 (周一起, 按周), today 为本地日期。 */
export function trendOf(rows: TrendRow[], today: string, labelOf: (ts: number) => string): { days: GithubTrendSeries; weeks: GithubTrendSeries } {
  const days = lastDates(today, GITHUB_TREND_DAYS);
  const first = dayNo(days[0] as string);
  const daySeries = seriesOf(rows, days, (d) => {
    const i = dayNo(d) - first;
    return i < GITHUB_TREND_DAYS ? i : -1;
  }, labelOf);
  const monday = dayNo(today) - ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % WEEK);
  const w0 = monday - (GITHUB_TREND_WEEKS - 1) * WEEK;
  const weeks = Array.from({ length: GITHUB_TREND_WEEKS }, (_, k) => new Date((w0 + k * WEEK) * DAY_MS).toISOString().slice(0, 10));
  const weekSeries = seriesOf(rows, weeks, (d) => {
    const n = dayNo(d) - w0;
    return n >= 0 && n <= dayNo(today) - w0 ? Math.floor(n / WEEK) : -1;
  }, labelOf);
  return { days: daySeries, weeks: weekSeries };
}

/** 窗口内最早要读的行: 12 周的第一天往前一天, 防时区差。 */
export const trendSince = (now: number) => now - (GITHUB_TREND_WEEKS * WEEK + 1) * DAY_MS;

export function footprintOf(r: TrendRow): GithubFootprint {
  const b = r.body;
  const f: GithubFootprint = { repo: String(b.repo ?? ""), url: String(b.url ?? ""), at: r.ts };
  if (b.d) f.description = String(b.d);
  if (b.p === true) f.private = true;
  if (typeof b.s === "number") f.stars = b.s;
  if (b.f === true) f.fork = true;
  if (b.f === true && b.up) f.parent = String(b.up);
  return f;
}
