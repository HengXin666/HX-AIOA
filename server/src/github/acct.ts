import type {
  GithubActivityResult,
  GithubBranchesResult,
  GithubAvailableResult,
  GithubDailyResult,
  GithubDay,
  GithubTrendResult,
  GithubHeatmap,
  GithubHistoryKind,
  GithubHistoryResult,
  GithubQuotaResult,
  GithubTokenSource,
  GithubRepoDetail,
  GithubRun,
  GithubReposResult,
  GithubSyncResult,
} from "@hx-aioa/protocol";
import { GITHUB_SYNC_MAX_REPOS, KV_GITHUB_ACTIVITY_ETAG, KV_GITHUB_ACTIVITY_SYNCED, KV_GITHUB_HEATMAP, KV_GITHUB_LOGIN, KV_GITHUB_REPO_IDX, KV_GITHUB_PICKS, KV_GITHUB_SYNCED, KV_GITHUB_HOOK_SEEN } from "../constants";
import type { Registry } from "../registry";
import { fetchActivity, fetchAvailable, fetchLogin, fetchQuota } from "./account";
import { ActivityStore, statsOf } from "./activity";
import { applyGithubEvent } from "./apply";
import { fetchBranches } from "./branches";
import { cfCached, cfDrop } from "../cf-cache";
import { GITHUB_BRANCH_DEFAULT_DAYS, GITHUB_TREND_PARTS } from "@hx-aioa/protocol";
import { dailyOf, dayStart, streakOf } from "./daily";
import { type HeatState, HeatYears, KV_HEAT_STATE, backfillOf, backfillStep, emptyState, noteDate, yearKey, yearOf } from "./backfill";
import { type LegacyHeat, commitsByDate, dateIn, heatDates } from "./heatmap";
import { HistoryFail, fetchHistory, historyTtl } from "./history";
import { calendarStep } from "./calendar";
import { type TrendState, TrendStore, emptyTrend, footprintOf, seriesOf, needsRefill, trendDone, trendOf, trendSince, trendStep } from "./trend";
import { GithubStore, emptyMeta, repoKey } from "./store";
import type { Kv } from "./ns";
import { HookFresh } from "./hook-fresh";
import { type Picks, syncGithub, trackedRepos } from "./sync";

const NO_PICKS: Picks = { picks: [], hidden: [] };
// 分支状况 10 分钟缓存 (内存 + 边缘), 下拉刷新可跳过
const BRANCH_CACHE_MS = 10 * 60_000;
// Actions 额度 (#766): 账单按小时出数, 缓存 1 小时 (内存 + 边缘, 不写 DO); 手动刷新也至少隔 5 分钟
const QUOTA_CACHE_MS = 60 * 60_000;
const QUOTA_FRESH_MS = 5 * 60_000;
const GUESS_BASE = "main";
const HEAT_SCAN_MS = 31 * 24 * 3600_000;
const HEAT_LIVE_MS = 2 * 24 * 3600_000;
// 一个本地日最长 25 小时 (夏令时), 从最早新动态往前退 26 小时一定盖住它所在的那一整天
const DAY_PAD_MS = 26 * 3600_000;
/** 热力图自举每次扫多长一段 (#23111): 31 天保留期分 4 次扫完, 不在一次 cron 里整扫。 */
const HEAT_BOOT_MS = 8 * 24 * 3600_000;
// 每次回填最多拉几页 (一页一次 GitHub 调用): 每天 cron 一次; 同步每 30 分钟一次, 只用同步剩下的子请求额度
export const HEAT_CRON_PAGES = 30;
const HEAT_SYNC_PAGES = 5;
// 免费计划每次调用 50 个子请求: 同步每个仓库 4 个, 再给动态, 待办同步, CF 额度检查留一些 (12 个);
// 剩下的 38 个是一次 cron 给仓库, 走势, 热力图回填的总额, 多个账号时平分 (#200)
const SUBREQUESTS = 50;
const SYNC_CALLS_PER_REPO = 4;
const SUBREQ_RESERVED = 12;
export const SYNC_SHARE = SUBREQUESTS - SUBREQ_RESERVED;
// 走势 (#142): 每次同步至少 1 次 GraphQL, 补历史时用剩余额度最多再翻 3 页
const KV_TREND = "githubTrend";
const TREND_PAGES = 4;
// 走势快照多久刷新一次: 补完历史之后定时同步隔 3 小时才拉一次, 手动同步与没补完时照常
export const TREND_SNAP_MS = 3 * 3600_000;
// 动态同步时刻 (#1388): 记在内存, 拉到新内容或离上次落库超过这么久才落一次 KV; 实例被回收后页面看到的 "同步于" 最多早这么多
export const ACT_SYNCED_PERSIST_MS = 3 * 3600_000;
const MIN_MS = 60_000;

/**
 * 一个账号的 GitHub 页面状态 (#200 起按账号独享): 关注仓库, PR / Issue / CI, 动态, 走势, 热力图都是这个账号自己的,
 * 用这个账号自己的令牌同步; webhook 增量更新。表名与 KV 键带账号后缀 (主人没有后缀, 见 ns.ts)。
 */
export class GithubAcct {
  readonly store: GithubStore;
  private readonly activityStore: ActivityStore;
  private readonly trendStore: TrendStore;
  private heatLock: Promise<unknown> = Promise.resolve();
  // 动态同步时刻: 内存里的最新值与上次落库的值 (#1388)
  private actSynced = 0;
  private actSaved: number | null = null;
  // 收到过同步结果的仓库 (小写): 子号只收这些仓库的 webhook, 免得关注了自己看不到的仓库就能收到它的事件
  private synced: Set<string> | null = null;
  // webhook 健康的仓库定时同步跳过 (#1190); 账号各记各的 (表与令牌都按账号分)
  private fresh: HookFresh | null = null;
  private hooks(): HookFresh {
    return (this.fresh ??= new HookFresh(this.storage, KV_GITHUB_HOOK_SEEN));
  }

  constructor(
    sql: SqlStorage,
    private readonly storage: Kv,
    // 仓库来源里的 GitHub 数据源是主人配的, 只算进主人的关注列表; 子号为 null
    private readonly registry: Registry | null,
    readonly uid: string,
    private readonly tokenFn: () => Promise<string | undefined>,
    private readonly sfx = "",
    // 令牌来源 (#780): 额度读不到账单时指引不同 (自己绑定的 / 部署兜底的)
    private readonly sourceFn: () => GithubTokenSource = () => "bound",
  ) {
    this.store = new GithubStore(sql, storage, sfx);
    this.activityStore = new ActivityStore(sql, sfx);
    this.trendStore = new TrendStore(storage, sql, sfx);
  }

  /** 换了令牌可能换了 GitHub 账号, 清掉按 login 缓存的东西。 */
  async resetLogin(): Promise<void> {
    await this.storage.delete([KV_GITHUB_LOGIN, KV_GITHUB_ACTIVITY_ETAG]);
  }

  /** 子号的 webhook 只认它自己同步到过的关注仓库; 主人照旧 (收到就记, 来源都是主人配的)。 */
  async watches(repo: string): Promise<boolean> {
    this.synced ??= new Set((await this.store.repoIndex()).map((m) => repoKey(m.repo)));
    if (!this.synced.has(repoKey(repo))) return false;
    return (await this.tracked()).some((r) => repoKey(r) === repoKey(repo));
  }

  apply(kind: string, body: unknown): void {
    try {
      applyGithubEvent(this.store, kind, body);
      this.synced = null;
      const repo = String(((body as { repository?: { full_name?: unknown } })?.repository?.full_name as string | undefined) ?? "");
      void this.hooks().hook(repo).catch((e: unknown) => console.error("记 webhook 时间失败:", e));
    } catch (e) {
      console.error("GitHub 状态更新失败:", kind, e);
    }
  }

  private async choice(): Promise<Picks> {
    return (await this.storage.get<Picks>(KV_GITHUB_PICKS)) ?? NO_PICKS;
  }

  private async tracked(): Promise<string[]> {
    return trackedRepos(this.store, this.registry, await this.choice());
  }

  /** 关注清单 (owner/name), 与 GitHub 页同一套算法; hxoad 签名读 (#1376) 用。 */
  trackedList(): Promise<string[]> {
    return this.tracked();
  }

  async repos(): Promise<GithubReposResult> {
    const now = Date.now();
    const repos = (await this.tracked()).map((r) => this.store.summary(this.store.meta(r) ?? emptyMeta(r, now)));
    repos.sort((a, b) => b.updatedAt - a.updatedAt);
    const synced = Boolean(await this.tokenFn()) && Boolean(await this.storage.get<number>(KV_GITHUB_SYNCED));
    return { repos, synced };
  }

  async detail(repo: string): Promise<GithubRepoDetail | null> {
    const meta = this.store.meta(repo);
    if (meta) return this.store.detail(meta);
    const known = (await this.tracked()).find((r) => repoKey(r) === repoKey(repo));
    return known ? this.store.detail(emptyMeta(known, Date.now())) : null;
  }

  private async login(token: string): Promise<string> {
    const cached = await this.storage.get<string>(KV_GITHUB_LOGIN);
    if (cached) return cached;
    const login = await fetchLogin(token);
    await this.storage.put(KV_GITHUB_LOGIN, login);
    return login;
  }

  async available(): Promise<GithubAvailableResult | null> {
    const token = await this.tokenFn();
    if (!token) return null;
    const [login, list, tracked] = await Promise.all([this.login(token), fetchAvailable(token), this.tracked()]);
    const keys = new Set(tracked.map(repoKey));
    return { login, repos: list.map((r) => ({ ...r, tracked: keys.has(repoKey(r.repo)) })) };
  }

  // 整体替换关注列表: 列表里的都显示, 之前显示但不在列表里的隐藏
  async setTracked(repos: string[]): Promise<GithubReposResult> {
    const before = await this.tracked();
    const keys = new Set(repos.map(repoKey));
    const hidden = before.filter((r) => !keys.has(repoKey(r)));
    await this.storage.put(KV_GITHUB_PICKS, { picks: repos, hidden } satisfies Picks);
    return this.repos();
  }

  async activity(since: number, until: number): Promise<GithubActivityResult> {
    const items = this.activityStore.range(since, until);
    const login = (await this.storage.get<string>(KV_GITHUB_LOGIN)) ?? "";
    const syncedAt = await this.lastSync();
    return { login, since, until, items, stats: statsOf(items), ...(syncedAt ? { syncedAt } : {}) };
  }

  /** 最近 days 天每天的提交 / PR / Issue, 加上关注仓库当前未处理的 PR 与 Issue。 */
  async daily(days: number, tz: number, now = Date.now()): Promise<GithubDailyResult> {
    const since = dayStart(now, tz) - (days - 1) * 24 * 3600_000;
    const list = dailyOf(this.activityStore.range(since, now + 60_000), now, days, tz);
    await this.dailyFromTrend(list, tz, since);
    const { repos } = await this.repos();
    const login = (await this.storage.get<string>(KV_GITHUB_LOGIN)) ?? "";
    const syncedAt = await this.lastSync();
    return {
      login,
      days: list,
      openPrs: repos.reduce((n, r) => n + r.openPrs, 0),
      openIssues: repos.reduce((n, r) => n + r.openIssues, 0),
      streak: streakOf(list),
      ...(syncedAt ? { syncedAt } : {}),
    };
  }

  /**
   * 事件 API 只有最近 300 条, 推送也不带提交数, 热闹时连两天都盖不住 (#142): 走势同步过后,
   * 提交 / PR / Issue / 评审 / 评论改用走势表的数, 推送次数仍来自动态。
   */
  private async dailyFromTrend(list: GithubDay[], tz: number, since: number): Promise<void> {
    if (!(await this.storage.get<TrendState>(KV_TREND))?.at) return;
    const labelOf = (ts: number) => new Date(ts + tz * MIN_MS).toISOString().slice(0, 10);
    const idx = new Map(list.map((d, i) => [d.day, i]));
    const s = seriesOf(await this.trendStore.since(since - 24 * 3600_000), list.map((d) => d.day), (d) => idx.get(d) ?? -1, labelOf);
    s.points.forEach((p, i) => {
      const d = list[i];
      if (!d) return;
      Object.assign(d, { commits: p.commits, prOpened: p.prOpened, prMerged: p.prMerged, prClosed: p.prClosed, issueOpened: p.issueOpened, issueClosed: p.issueClosed + p.issueDropped, reviews: p.reviews, comments: p.prComments + p.issueComments });
    });
  }

  /**
   * 走势与 ETag (#142): 按天 14 格 + 按周 12 格 + 足迹, 只读库不调 GitHub; 同步时间与今天没变就 304。
   * 带 repo (#144) 只算这个仓库的行, 足迹为空, 给单仓库页的混合图。
   */
  async trend(tz: string, now = Date.now(), repo?: string): Promise<{ body: GithubTrendResult; tag: string }> {
    const st = await this.storage.get<TrendState>(KV_TREND);
    const login = (await this.storage.get<string>(KV_GITHUB_LOGIN)) ?? "";
    const today = dateIn(now, tz);
    const rows = await this.trendStore.since(trendSince(now));
    const mine = repo ? rows.filter((r) => repoKey(String(r.body.repo ?? "")) === repoKey(repo)) : rows;
    const { days, weeks } = trendOf(mine, today, (ts) => dateIn(ts, tz));
    const body: GithubTrendResult = {
      login,
      days,
      weeks,
      created: repo ? [] : (await this.trendStore.footprints("repo")).map(footprintOf),
      starred: repo ? [] : (await this.trendStore.footprints("star")).map(footprintOf),
      backfill: { done: trendDone(st) },
      ...(st?.at ? { syncedAt: st.at } : {}),
      ...(st?.errs?.length ? { errors: st.errs } : {}),
    };
    const errs = (st?.errs ?? []).map((e) => e.part).join(".");
    return { body, tag: `t-${repo ? repoKey(repo) : ""}-${tz}-${today}-${st?.at ?? 0}${errs ? `-e.${errs}` : ""}` };
  }

  /** 走势同步: 一次 GraphQL 拿全, 补历史时多翻几页; 失败只记错误 (#2074 整轮失败也按部分记进状态, 变了才写), 不影响仓库同步。 */
  private async syncTrend(token: string, pages: number, st: TrendState, now = Date.now()): Promise<string | null> {
    try {
      await trendStep(this.trendStore, token, st, now, pages);
      await this.storage.put(KV_TREND, st);
      return st.errs?.length ? `走势: 部分没拿到 (${st.errs.map((e) => `${e.part}: ${e.message}`).join("; ")})` : null;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const errs = GITHUB_TREND_PARTS.map((part) => ({ part, message }));
      if (JSON.stringify(errs) !== JSON.stringify(st.errs)) await this.storage.put(KV_TREND, { ...st, errs }).catch(() => undefined);
      return `走势: ${message}`;
    }
  }

  /** 走势该不该拉: 手动, 没补完历史, 或离上次超过 TREND_SNAP_MS。 */
  async trendDue(force: boolean, now: number): Promise<{ st: TrendState; due: boolean }> {
    const st = (await this.storage.get<TrendState>(KV_TREND)) ?? emptyTrend();
    return { st, due: force || !trendDone(st) || needsRefill(st, now) || now - (st.at ?? 0) >= TREND_SNAP_MS };
  }

  /**
   * 只刷走势快照 (#2074): hxoad 新鲜的账号定时同步跳过仓库, 动态与热力回填, 但 Hub 快照照旧低频刷新 (规则同 sync);
   * 没有令牌或没到点返回 null (不写任何东西)。
   */
  async snapTrend(share = SYNC_SHARE, now = Date.now()): Promise<GithubSyncResult | null> {
    const token = await this.tokenFn();
    if (!token) return null;
    const { st, due } = await this.trendDue(false, now);
    if (!due) return null;
    const err = await this.syncTrend(token, Math.max(1, Math.min(TREND_PAGES, share)), st, now);
    return { ok: !err, repos: 0, ...(err ? { error: err } : {}) };
  }

  /** 热力图状态与年份行的读改写串行执行, cron 与同步同时跑时不会重复累计。 */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.heatLock.then(fn, fn);
    this.heatLock = run.catch(() => undefined);
    return run;
  }

  /** 每天 cron (#134): 最近 31 天动态按天并进年份行, 有 token 时再回填 budget 页历史提交。 */
  refreshHeatmap(tz: string, now = Date.now(), budget = HEAT_CRON_PAGES): Promise<HeatState> {
    return this.serial(async () => {
      const state = (await this.storage.get<HeatState>(KV_HEAT_STATE)) ?? emptyState(now);
      const from = this.scanFrom(state, tz, now);
      state.tz = tz;
      const boot = this.bootWindow(state, now);
      const years = new HeatYears(this.storage);
      const legacy = await this.storage.get<LegacyHeat>(KV_GITHUB_HEATMAP);
      const events = [...commitsByDate([...new Map([...(from === null ? [] : this.activityStore.pushes(from)), ...(boot ? this.activityStore.pushes(boot[0], boot[1]) : [])].map((i) => [i.id, i])).values()], tz), ...Object.entries(legacy?.days ?? {})];
      await years.load(events.map(([d]) => yearOf(d)));
      for (const [d, n] of events) {
        years.add("e", d, n);
        noteDate(state, d);
      }
      await this.backfill(state, years, budget, now);
      // 过期动态每天删一次 (#1388, 原来每 30 分钟的同步里删); 删完再定水位 (#1544), 删掉最大 rowid 后新插的行不会落在水位之下
      this.activityStore.prune(now);
      state.rid = Math.min(state.rid ?? 0, this.activityStore.top());
      state.updated = now;
      await this.storage.put({ ...years.changes(), [KV_HEAT_STATE]: state });
      if (legacy) await this.storage.delete(KV_GITHUB_HEATMAP);
      return state;
    });
  }

  /**
   * 这次从哪儿扫动态 (#1544): 年份行按天取最大, 只要把有新动态的那几天整天重扫, 结果就和扫 31 天一样。
   * 水位是上次扫完 (并删完过期) 时的最大 rowid, 跟着每天本来就写的热力图状态走; 第一次, 换时区, 动态表清空过 (rowid 回退) 整扫。
   */
  private scanFrom(state: HeatState, tz: string, now: number): number | null {
    const full = now - HEAT_SCAN_MS;
    const was = state.rid;
    const top = this.activityStore.top();
    state.rid = top;
    // 整扫改自举 (#23111): 这次只扫最近 HEAT_BOOT_MS, 更早的记进 boot, 之后每天往前扫一段
    if (was === undefined || state.tz !== tz || top < was) return (state.boot = now - HEAT_BOOT_MS), Math.max(full, state.boot - DAY_PAD_MS);
    const ts = this.activityStore.since(was);
    return ts === null ? null : Math.max(full, ts - DAY_PAD_MS);
  }

  /** 自举的这一段 [lo, hi): hi 是上次扫到的下沿, lo 往前 HEAT_BOOT_MS 再垫一天 (按天取最大, 跨段的那天整天落在后扫的这段里); 扫到保留期就结束。刚开自举的这一次不扫。 */
  private bootWindow(state: HeatState, now: number): [number, number] | null {
    const hi = state.boot;
    if (hi === undefined) return null;
    const full = now - HEAT_SCAN_MS;
    if (hi <= full) return (delete state.boot), null;
    if (hi >= now - HEAT_BOOT_MS) return null;
    const lo = hi - HEAT_BOOT_MS;
    state.boot = lo;
    return [Math.max(full, lo - DAY_PAD_MS), hi];
  }

  private async backfill(state: HeatState, years: HeatYears, budget: number, now: number): Promise<void> {
    const token = await this.tokenFn();
    if (!token) return;
    // 先用贡献日历一次铺满全部历史 (#140), 再按仓库慢慢补提交
    await calendarStep(token, state, years, now).catch((e) => console.error("贡献日历回填失败:", e));
    if (budget <= 0 || !state.tz) return;
    try {
      const login = await this.login(token);
      await backfillStep({ token, login, repos: await this.tracked(), state, years, tz: state.tz, budget, now });
    } catch (e) {
      console.error("热力图历史回填失败:", e);
    }
  }

  /** 同步时顺带回填几页; 还没算过热力图 (不知道时区) 时跳过, 没拉到东西不写。 */
  private heatSync(budget: number, now = Date.now()): Promise<void> {
    return this.serial(async () => {
      // 还没算过热力图也照样回填: 点同步就该看到全部历史 (#140)
      const state = (await this.storage.get<HeatState>(KV_HEAT_STATE)) ?? emptyState(now);
      const before = JSON.stringify(state.repos);
      const years = new HeatYears(this.storage);
      await this.backfill(state, years, budget, now);
      const changes = years.changes();
      if (!Object.keys(changes).length && JSON.stringify(state.repos) === before) return;
      state.updated = now;
      await this.storage.put({ ...changes, [KV_HEAT_STATE]: state });
    });
  }

  /** 热力图与 ETag: 年份行 + 最近两天的实时提交; 还没算过时当场算一次 (不调 GitHub)。year 为空时是最近 140 天。 */
  async heatmap(tz: string, now = Date.now(), year?: number): Promise<{ map: GithubHeatmap; tag: string }> {
    const state = (await this.storage.get<HeatState>(KV_HEAT_STATE)) ?? (await this.refreshHeatmap(tz, now, 0));
    const today = dateIn(now, tz);
    const dates = heatDates(today, year);
    const years = new HeatYears(this.storage);
    await years.load(dates.map(yearOf));
    const live = commitsByDate(this.activityStore.pushes(now - HEAT_LIVE_MS), tz);
    const days = dates.map((date) => ({ date, commits: Math.max(years.count(date), live.get(date) ?? 0) }));
    const thisYear = yearOf(today);
    const list = [...new Set([thisYear, ...state.years])].filter((y) => y <= thisYear).sort((a, b) => b - a);
    const map: GithubHeatmap = { days, updated: state.updated, years: list, backfill: backfillOf(state, await this.tracked()) };
    if (year) map.year = year;
    const sum = [...live.values()].reduce((a, b) => a + b, 0);
    // w: 最近窗口改成按周一补齐 (#144), 换个前缀让旧缓存失效
    return { map, tag: `w${year ?? 0}-${tz}-${today}-${state.updated}-${sum}` };
  }

  /** 仓库全部历史的一页 (#134): 只给关注的仓库, 按 (仓库, 类别, 游标) 放 Cache API, 不落库。 */
  async history(repo: string, kind: GithubHistoryKind, before: string, now = Date.now()): Promise<GithubHistoryResult | null> {
    const token = await this.tokenFn();
    if (!token) return null;
    const known = (await this.tracked()).find((r) => repoKey(r) === repoKey(repo));
    if (!known) throw new HistoryFail(404, "没有关注这个仓库");
    return cfCached(`gh-hist${this.sfx}:${repoKey(known)}:${kind}:${before}`, historyTtl(kind, before, now), now, () => fetchHistory(token, known, kind, before));
  }

  /** 关注仓库里最近 days 天活跃, 还没合入默认分支的分支。fresh 跳过缓存。 */
  async branches(days: number, fresh: boolean, now = Date.now()): Promise<GithubBranchesResult | null> {
    const token = await this.tokenFn();
    if (!token) return null;
    return cfCached(`gh-branches${this.sfx}:${days}`, fresh ? 0 : BRANCH_CACHE_MS, now, () => this.loadBranches(token, days, now));
  }

  /** webhook 说分支变了: 丢掉默认天数那份缓存, 下次取拿新的。 */
  dropBranches(): void {
    cfDrop(`gh-branches${this.sfx}:${GITHUB_BRANCH_DEFAULT_DAYS}`);
  }

  /** 本月 Actions 额度 (全局与分仓库)。没有令牌返回 null。 */
  async quota(fresh: boolean, now = Date.now()): Promise<GithubQuotaResult | null> {
    const token = await this.tokenFn();
    if (!token) return null;
    return cfCached(`gh-quota${this.sfx}`, fresh ? QUOTA_FRESH_MS : QUOTA_CACHE_MS, now, async () => fetchQuota(token, await this.tracked(), now, this.sourceFn()));
  }

  private async loadBranches(token: string, days: number, now: number): Promise<GithubBranchesResult> {
    // 每个仓库的 runs 只读一次, 各分支共用
    const runs = new Map<string, GithubRun[]>();
    const runsOf = (repo: string) => runs.get(repo) ?? runs.set(repo, this.store.runs(repo)).get(repo)!;
    const ci = (repo: string, branch: string) => runsOf(repo).find((r) => r.branch === branch)?.status;
    const want = (await this.tracked()).map((repo) => ({ repo, base: this.store.meta(repo)?.defaultBranch ?? GUESS_BASE }));
    const repos = await fetchBranches(token, want, days, ci, now);
    // 默认分支猜错的 (还没同步过的仓库) 用查到的名字再查一次
    const redo = repos.flatMap((r, i) => (r.defaultBranch && r.defaultBranch !== want[i]?.base ? [{ i, repo: r.repo, base: r.defaultBranch }] : []));
    if (redo.length) {
      const again = await fetchBranches(token, redo, days, ci, now);
      redo.forEach((x, k) => (repos[x.i] = again[k]!));
    }
    repos.sort((a, b) => (b.branches[0]?.at ?? 0) - (a.branches[0]?.at ?? 0));
    return { at: now, days, repos };
  }

  private async syncActivity(token: string, force: boolean, now = Date.now()): Promise<string | null> {
    try {
      const login = await this.login(token);
      const etag = await this.storage.get<string>(KV_GITHUB_ACTIVITY_ETAG);
      const r = await fetchActivity(token, login, etag);
      const wrote = r ? this.activityStore.add(r.items, now) : 0;
      if (r?.etag && r.etag !== etag) await this.storage.put(KV_GITHUB_ACTIVITY_ETAG, r.etag);
      await this.lastSync();
      const saved = this.actSaved ?? 0;
      this.actSynced = now;
      // 没拉到新内容时同步时刻只记内存 (#1388), 隔 ACT_SYNCED_PERSIST_MS 才落一次
      if (force || wrote > 0 || now - saved >= ACT_SYNCED_PERSIST_MS) {
        await this.storage.put(KV_GITHUB_ACTIVITY_SYNCED, now);
        this.actSaved = now;
      }
      return null;
    } catch (e) {
      return `动态: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  /** 停用插件并清除这个账号的数据: 表与关注列表, 登录名, 同步时间一起清掉; 返回删掉的行数。 */
  async purge(): Promise<number> {
    this.synced = null;
    this.actSynced = 0;
    this.actSaved = 0;
    const n = this.store.clear() + this.activityStore.clear() + (await this.trendStore.clear());
    const heat = (await this.storage.get<HeatState>(KV_HEAT_STATE))?.years ?? [];
    const keys = [KV_GITHUB_PICKS, KV_GITHUB_LOGIN, KV_GITHUB_SYNCED, KV_GITHUB_HOOK_SEEN, KV_GITHUB_ACTIVITY_ETAG, KV_GITHUB_ACTIVITY_SYNCED, KV_GITHUB_HEATMAP, KV_HEAT_STATE, KV_TREND, KV_GITHUB_REPO_IDX];
    await this.storage.delete([...keys, ...heat.map(yearKey)]);
    return n;
  }

  /** 上次同步动态的时间 (多个账号时先同步最久没同步的)。 */
  async lastSync(): Promise<number> {
    if (this.actSaved === null) this.actSaved = (await this.storage.get<number>(KV_GITHUB_ACTIVITY_SYNCED)) ?? 0;
    return Math.max(this.actSynced, this.actSaved);
  }

  /**
   * 同步: share 为这次能用的子请求数 (多个账号平分, 单个账号时与 #200 前一样); force 为手动同步。没有令牌返回 null。
   * 走势只在手动, 没补完历史, 或离上次超过 TREND_SNAP_MS 时拉, 省下的子请求留给热力图回填。
   */
  async sync(share = SYNC_SHARE, force = false): Promise<GithubSyncResult | null> {
    const token = await this.tokenFn();
    if (!token) return null;
    const now = Date.now();
    const max = Math.max(1, Math.min(GITHUB_SYNC_MAX_REPOS, Math.floor((share - 1) / SYNC_CALLS_PER_REPO)));
    const room = share - SYNC_CALLS_PER_REPO * Math.min((await this.tracked()).length, max);
    const { st, due } = await this.trendDue(force, now);
    const pages = due ? Math.max(1, Math.min(TREND_PAGES, room + 1)) : 0;
    const [r, actErr, trendErr] = await Promise.all([syncGithub(this.store, this.registry, token, await this.choice(), now, max, this.hooks()), this.syncActivity(token, force, now), due ? this.syncTrend(token, pages, st, now) : null]);
    this.synced = null;
    // 只用来判断 "同步过没有", 写一次就够 (#169)
    if (r.repos > 0 && !(await this.storage.get<number>(KV_GITHUB_SYNCED))) await this.storage.put(KV_GITHUB_SYNCED, Date.now());
    await this.heatSync(Math.max(0, Math.min(HEAT_SYNC_PAGES, due ? room - pages + 1 : room))).catch((e) => console.error("热力图回填失败:", e));
    for (const err of [actErr, trendErr]) {
      if (!err) continue;
      r.ok = false;
      r.error = r.error ? `${r.error}; ${err}` : err;
    }
    return r;
  }
}
