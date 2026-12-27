import { PATH_GITHUB_TRACKED } from "./paths";

// GitHub 接入是 L2a 插件: 代码随部署发布, 管理员放行后每个账号自己启用 (#200), 启用了的账号才有接口, webhook 入库, 定时回填
export const GITHUB_PLUGIN = "hengxin666.github";
// 铃铛总览只画这一张 overview.card (#1361), 同插件清单的挂载 id
export const GITHUB_TODAY_MOUNT = `${GITHUB_PLUGIN}.today`;

// GitHub 页面: 仓库摘要与详情, 由 webhook 增量维护, 可用 GITHUB_TOKEN 回填。时间字段都是毫秒时间戳
export const GITHUB_CI_STATUSES = ["success", "failure", "running", "cancelled", "unknown"] as const;
export type GithubCiStatus = (typeof GITHUB_CI_STATUSES)[number];

export const GITHUB_TIMELINE_KINDS = ["push", "pr", "issue", "ci", "release", "star", "comment"] as const;
export type GithubTimelineKind = (typeof GITHUB_TIMELINE_KINDS)[number];

export type GithubPush = { at: number; by: string; branch: string; commits: number; sha?: string };
// 仓库详情里的活跃分支: 按最近推送倒序, ci 是该分支最近一次 CI 的结果
export type GithubBranch = GithubPush & { ci?: GithubCiStatus };
export type GithubCi = { status: GithubCiStatus; workflow: string; branch: string; url: string; at: number };

export type GithubRepoSummary = {
  repo: string;
  url: string;
  description?: string;
  stars: number;
  openPrs: number;
  openIssues: number;
  defaultBranch?: string;
  lastPush?: GithubPush;
  ci?: GithubCi;
  // fork 来的仓库 (#144): parent 为上游 owner/repo, 自建的不带这两个字段
  fork?: boolean;
  parent?: string;
  updatedAt: number;
};

export type GithubPr = { number: number; title: string; author: string; url: string; draft: boolean; updatedAt: number };
export type GithubIssue = { number: number; title: string; author: string; url: string; updatedAt: number; labels: string[] };
export type GithubRun = { workflow: string; branch: string; status: GithubCiStatus; url: string; at: number };
export type GithubTimelineItem = { ts: number; kind: GithubTimelineKind; title: string; url: string };

export type GithubRepoDetail = {
  repo: GithubRepoSummary;
  prs: GithubPr[];
  issues: GithubIssue[];
  runs: GithubRun[];
  timeline: GithubTimelineItem[];
  // webhook 收到过推送的分支, 最近的在前, 最多 GITHUB_BRANCHES 个
  branches?: GithubBranch[];
};

export type GithubReposResult = { repos: GithubRepoSummary[]; synced: boolean };
export type GithubSyncResult = { ok: boolean; repos: number; error?: string };

// 可选仓库: GITHUB_TOKEN 能看到的仓库, tracked 表示已在 GitHub 页面里
export type GithubAvailableRepo = { repo: string; private: boolean; description?: string; pushedAt: number; tracked: boolean };
export type GithubAvailableResult = { login: string; repos: GithubAvailableRepo[] };
// PUT 整体替换关注列表
export type GithubTrackedRequest = { repos: string[] };
// hxoad 签名读关注清单 (#1376, GET PATH_GITHUB_TRACKED): 只有清单, 不带令牌与密钥
export type GithubTrackedResult = { repos: string[] };
/** 签名正文: 方法, 路径, 时间戳 (X-Hxoa-Timestamp 原样) 用换行连起来, 与 hxoad v2.31.0 签的同一串字节。 */
export const githubTrackedSignText = (ts: string): string => `GET\n${PATH_GITHUB_TRACKED}\n${ts}`;

// 个人动态: 来自 GitHub 用户事件流, ETag 增量拉取, 保留 30 天
export const GITHUB_ACTIVITY_KINDS = ["push", "pr", "review", "issue", "comment", "create", "delete", "release", "star", "fork", "other"] as const;
export type GithubActivityKind = (typeof GITHUB_ACTIVITY_KINDS)[number];
// action: PR / Issue 的动作 (opened / closed / merged / reopened), 旧数据没有时按标题推断
export type GithubActivityItem = { id: string; ts: number; kind: GithubActivityKind; repo: string; title: string; url: string; commits?: number; action?: string };
export type GithubActivityStats = { pushes: number; commits: number; prs: number; issues: number; comments: number; repos: number };
// 每日统计: 柱状图用, day 是客户端时区的日期 (YYYY-MM-DD), start 为当天零点
export type GithubDay = {
  day: string;
  start: number;
  commits: number;
  pushes: number;
  prOpened: number;
  prMerged: number;
  prClosed: number;
  issueOpened: number;
  issueClosed: number;
  reviews: number;
  comments: number;
};
// open*: 关注的仓库当前还开着的 PR / Issue; streak: 截至今天连续有动态的天数
export type GithubDailyResult = { login: string; days: GithubDay[]; openPrs: number; openIssues: number; streak: number; syncedAt?: number };
export const GITHUB_DAILY_DEFAULT_DAYS = 14;
export const GITHUB_DAILY_MAX_DAYS = 30;

export type GithubActivityResult = { login: string; since: number; until: number; items: GithubActivityItem[]; stats: GithubActivityStats; syncedAt?: number };

// 未合入分支: 有自己的提交 (ahead > 0), 没删, 也没通过 PR 合入; behind 是落后默认分支的提交数
export type GithubOpenBranch = {
  name: string;
  at: number;
  by?: string;
  ahead: number;
  behind: number;
  url: string;
  pr?: { number: number; url: string; draft: boolean };
  ci?: GithubCiStatus;
};
export type GithubRepoBranches = { repo: string; url: string; defaultBranch: string; branches: GithubOpenBranch[]; error?: string };
// days: 只算最近 days 天有提交的分支; 全局视图与单仓库共用
export type GithubBranchesResult = { at: number; days: number; repos: GithubRepoBranches[] };
export const GITHUB_BRANCH_DEFAULT_DAYS = 30;
export const GITHUB_BRANCH_MAX_DAYS = 90;

// 提交热力图 (#134): 不带 year 时为最近 GITHUB_HEATMAP_DAYS 天并往前补到那周周一 (#144), 带 year 时为该年 1 月 1 日到年底 (今年到今天); 按主人时区的日期
export type GithubHeatDay = { date: string; commits: number };
// 历史回填进度: repos 为关注的仓库数, pending 为全部历史还没拉完的; oldest 为有提交数据的最早一天
export type GithubHeatBackfill = { done: boolean; repos: number; pending: number; oldest?: string };
// years: 有数据的年份 (含今年), 新的在前
export type GithubHeatmap = { days: GithubHeatDay[]; updated: number; year?: number; years?: number[]; backfill?: GithubHeatBackfill };
export const GITHUB_HEATMAP_DAYS = 140;

// 仓库历史 (#134): 服务端代理 GitHub 分页, 按页缓存, 不落库; next 原样作为下一次的 before, 没有表示到头了
export const GITHUB_HISTORY_KINDS = ["commit", "pr", "issue", "release"] as const;
export type GithubHistoryKind = (typeof GITHUB_HISTORY_KINDS)[number];
// state: PR 为 open / closed / merged, Issue 为 open / closed
export type GithubHistoryItem = { id: string; ts: number; kind: GithubHistoryKind; title: string; url: string; by?: string; number?: number; state?: string };
export type GithubHistoryResult = { repo: string; kind: GithubHistoryKind; items: GithubHistoryItem[]; next?: string };
export const GITHUB_HISTORY_PAGE = 30;

// 走势 (#142): 一个接口给 GitHub 页全部折线 / 混合图; 按天 14 格与按周 (周一起) 12 格一起给, 切范围不再请求
// label: 那一格第一天 YYYY-MM-DD (设备时区); *Comments 是我发的评论; received 是范围内我新开的 Issue / PR 收到的评论总数
// issueClosed: 关闭完成 (含没写原因的); issueDropped (#145): 未完成就关 (不计划做, 重复)
export type GithubTrendPoint = {
  label: string;
  commits: number;
  prOpened: number;
  prMerged: number;
  prClosed: number;
  issueOpened: number;
  issueClosed: number;
  issueDropped: number;
  prComments: number;
  issueComments: number;
  reviews: number;
};
export type GithubTrendSeries = { points: GithubTrendPoint[]; received: number };
// 足迹: 我新建的仓库 (at 为创建时间, fork 时带上游 parent) 与我 star 的仓库 (at 为 star 时间, stars 为仓库星数), 新的在前
export type GithubFootprint = { repo: string; url: string; at: number; description?: string; private?: boolean; stars?: number; fork?: boolean; parent?: string };
// backfill.done: Issue / PR 与评论都已补到 12 周前; syncedAt 为最近一次走势同步
export type GithubTrendResult = {
  login: string;
  days: GithubTrendSeries;
  weeks: GithubTrendSeries;
  created: GithubFootprint[];
  starred: GithubFootprint[];
  backfill: { done: boolean };
  syncedAt?: number;
  // 可选 (#2074): 上一次拉取里没拿到的部分; 没有表示全拿到了; syncedAt 仍是上次成功 (含部分成功) 的时刻
  errors?: GithubTrendError[];
};
export const GITHUB_TREND_DAYS = 14;

// 走势一次 GraphQL 的各部分 (#2074): 提交, 评审, 新建仓库, star, 我开的 Issue, 我开的 PR, 我的评论
export const GITHUB_TREND_PARTS = ["commits", "reviews", "created", "starred", "issues", "prs", "comments"] as const;
export type GithubTrendPart = (typeof GITHUB_TREND_PARTS)[number];
export type GithubTrendError = { part: GithubTrendPart; message: string };
export const GITHUB_TREND_PART_LABEL: Record<GithubTrendPart, string> = { commits: "提交", reviews: "评审", created: "新建仓库", starred: "star", issues: "Issue", prs: "PR", comments: "评论" };

// 走势快照多久没刷新算落后 (#2074): Hub 3 小时一刷, 超过 2 小时就提示 (两端与服务端视图共用, 切点 github.trend.sync 的 core:)
export const GITHUB_TREND_STALE_MS = 2 * 3600_000;
const SYNC_MIN_MS = 60_000;
export type GithubTrendSyncState = "ok" | "stale" | "partial" | "none";
export type GithubTrendSync = { state: GithubTrendSyncState; at?: number; behindHours?: number; failed: GithubTrendPart[] };

/** 走势新不新鲜: 没有 syncedAt 为 none; 有部分没拿到为 partial (压过 stale); 超过 GITHUB_TREND_STALE_MS 为 stale。纯函数。 */
export function githubTrendSync(r: Pick<GithubTrendResult, "syncedAt" | "errors">, now: number): GithubTrendSync {
  const failed = [...new Set((r.errors ?? []).map((e) => e.part))];
  const at = r.syncedAt;
  if (!at) return { state: "none", failed };
  const behindHours = Math.max(0, Math.floor((now - at) / HOUR_MS));
  const state: GithubTrendSyncState = failed.length ? "partial" : now - at > GITHUB_TREND_STALE_MS ? "stale" : "ok";
  return { state, at, behindHours, failed };
}

/** "MM-DD HH:mm"; tzMin 为本地时区比 UTC 快几分钟。 */
export const githubSyncTime = (ts: number, tzMin = 0): string => new Date(ts + tzMin * SYNC_MIN_MS).toISOString().slice(5, 16).replace("T", " ");

/** 一句话: 同步于 12-27 17:34 / 停在 12-27 17:34 · 落后 5 小时 / 同步失败 (评论) · 上次成功 12-27 17:34 / 还没同步过。 */
export function githubTrendSyncLabel(s: GithubTrendSync, fmt: (ts: number) => string = (ts) => githubSyncTime(ts)): string {
  if (s.state === "none" || !s.at) return "还没同步过";
  const t = fmt(s.at);
  // 全部失败不列部分
  const which = s.failed.length < GITHUB_TREND_PARTS.length ? ` (${s.failed.map((p) => GITHUB_TREND_PART_LABEL[p]).join(", ")})` : "";
  if (s.state === "partial") return `同步失败${which} · 上次成功 ${t}`;
  if (s.state === "stale") return `停在 ${t} · 落后 ${s.behindHours ?? 0} 小时`;
  return `同步于 ${t}`;
}
export const GITHUB_TREND_WEEKS = 12;

// #189: 我的 GitHub 绑定状态; show 为是否在个人信息页展示
export type GithubBinding = { set: boolean; login?: string; scopes?: string[]; at?: number; show: boolean };
// PUT /me/github: 带 token 就绑定 (先校验), 只带 show 就改展示开关
export type GithubBindInput = { token?: string; show?: boolean };
export type GithubProfileRepo = { repo: string; url: string; description?: string; stars: number; language?: string; pushed: number };
export type GithubProfile = {
  login: string;
  url: string;
  avatar?: string;
  name?: string;
  bio?: string;
  publicRepos: number;
  followers: number;
  following: number;
  repos: GithubProfileRepo[];
};
// 个人信息页: github 为 null 表示没绑定, 对方关了展示, 或插件没启用
export type UserProfile = { user: { id: string; name: string; display: string; role: string; created: number; avatar?: string }; github: GithubProfile | null; self: boolean };

// Actions 额度 (#766): 本月 (UTC 自然月) 账号私有仓库用掉的 Actions 分钟与计划内额度, 分仓库与按天; 等级服务端算, 两端照着上色
export const GITHUB_QUOTA_LEVELS = ["ok", "warn", "danger", "unknown"] as const;
export type GithubQuotaLevel = (typeof GITHUB_QUOTA_LEVELS)[number];
export const GITHUB_QUOTA_WARN = 0.7;
export const GITHUB_QUOTA_DANGER = 0.9;
// 计划每月含的私有仓库分钟与存储 (GB), 来源 GitHub 文档 "About billing for GitHub Actions"; 认不出的计划按 free
export const GITHUB_PLAN_QUOTA: Record<string, { minutes: number; storageGb: number }> = {
  free: { minutes: 2000, storageGb: 0.5 },
  pro: { minutes: 3000, storageGb: 1 },
  team: { minutes: 3000, storageGb: 2 },
  enterprise: { minutes: 50000, storageGb: 50 },
};
// 计入额度时的系统倍率: Linux 1, Windows 2, macOS 10
const OS_RATE: [RegExp, number][] = [
  [/mac/i, 10],
  [/windows/i, 2],
];
// 增强账单用量条目 (GET /users/{u}/settings/billing/usage), 只留用得到的字段
export type GithubUsageItem = { date: string; product: string; sku: string; quantity: number; unitType: string; netAmount: number; repositoryName?: string };
// 一个仓库本月的运行抽样 (actions/runs 最近一页): total 准, 时长与失败按抽到的算
export type GithubRunSample = { repo: string; private: boolean | null; total: number; sampled: number; failed: number; wallMin: number; error?: string };
// mine: 仓库属于令牌账号, 才计入这个账号的额度; minutes: 账单分钟 (已按倍率折算), 没有账单权限是 null
export type GithubQuotaRepo = {
  repo: string;
  mine: boolean;
  private: boolean | null;
  minutes: number | null;
  runs: number | null;
  failed: number;
  sampled: number;
  avgMin: number | null;
  error?: string;
};
export type GithubQuotaDay = { date: string; minutes: number };
// used: 计入额度的分钟 (私有仓库, 按倍率); free: 公开仓库的分钟 (不计费); paid: 本月已付美元; needScope: 令牌缺的权限名, 缺时账单项都是 null
export type GithubQuotaResult = {
  at: number;
  login: string;
  month: string;
  resetAt: number;
  plan: string | null;
  included: number;
  used: number | null;
  free: number | null;
  level: GithubQuotaLevel;
  storageGb: number | null;
  includedStorageGb: number;
  paid: number | null;
  days: GithubQuotaDay[];
  repos: GithubQuotaRepo[];
  needScope: string | null;
  // 读不到账单时的授权指引 (#780), 读得到时为 null
  auth: GithubAuthHelp | null;
  billingError: string | null;
};
export type GithubQuotaInput = {
  login: string;
  now: number;
  plan: string | null;
  usage: GithubUsageItem[] | null;
  privateRepos: string[] | null;
  samples: GithubRunSample[];
  needScope: string | null;
  auth?: GithubAuthHelp | null;
  billingError: string | null;
};
export const GITHUB_QUOTA_MAX_REPOS = 30;
const HOUR_MS = 3600_000;
const ROUND = 10;

export function githubQuotaLevel(used: number | null, included: number): GithubQuotaLevel {
  if (used === null || included <= 0) return "unknown";
  const f = used / included;
  return f >= GITHUB_QUOTA_DANGER ? "danger" : f >= GITHUB_QUOTA_WARN ? "warn" : "ok";
}

const rateOf = (sku: string) => OS_RATE.find(([re]) => re.test(sku))?.[1] ?? 1;
const round = (n: number) => Math.round(n * ROUND) / ROUND;
const fullName = (login: string, name: string) => (name.includes("/") ? name : `${login}/${name}`);
const lower = (s: string) => s.toLowerCase();

/** 本月 (UTC) 的起点与下个月 1 日 0 点。 */
export function githubQuotaMonth(now: number): { month: string; from: number; resetAt: number } {
  const d = new Date(now);
  const from = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  return { month: new Date(from).toISOString().slice(0, 7), from, resetAt: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) };
}

/** 账单条目 + 运行抽样 → 全局与分仓库; 纯函数, 服务端与单测共用。 */
export function githubQuotaOf(x: GithubQuotaInput): GithubQuotaResult {
  const { month, from, resetAt } = githubQuotaMonth(x.now);
  const key = (x.plan ?? "free").toLowerCase();
  const quota = GITHUB_PLAN_QUOTA[key] ?? GITHUB_PLAN_QUOTA.free!;
  const priv = new Set((x.privateRepos ?? []).map(lower));
  for (const s of x.samples) if (s.private) priv.add(lower(s.repo));
  const isPrivate = (repo: string) => (x.privateRepos === null && !x.samples.some((s) => lower(s.repo) === lower(repo)) ? null : priv.has(lower(repo)));
  const byRepo = new Map<string, number>();
  const byDay = new Map<string, number>();
  let used: number | null = null;
  let free: number | null = null;
  let gbHours: number | null = null;
  let paid: number | null = null;
  if (x.usage) {
    used = free = paid = 0;
    for (const it of x.usage.filter((u) => lower(u.product) === "actions" || lower(u.product) === "packages")) {
      paid += it.netAmount || 0;
      if (/gigabyte/i.test(it.unitType)) gbHours = (gbHours ?? 0) + it.quantity;
      if (lower(it.unitType) !== "minutes") continue;
      const repo = it.repositoryName ? fullName(x.login, it.repositoryName) : "";
      const min = it.quantity * rateOf(it.sku);
      if (repo) byRepo.set(repo, (byRepo.get(repo) ?? 0) + min);
      if (repo && isPrivate(repo) === false) {
        free += it.quantity;
        continue;
      }
      used += min;
      const day = it.date.slice(0, 10);
      byDay.set(day, (byDay.get(day) ?? 0) + min);
    }
  }
  const names = new Map<string, string>();
  for (const r of [...x.samples.map((s) => s.repo), ...byRepo.keys()]) if (!names.has(lower(r))) names.set(lower(r), r);
  const sample = (r: string) => x.samples.find((s) => lower(s.repo) === lower(r));
  const minutesOf = (r: string) => [...byRepo].filter(([k]) => lower(k) === lower(r)).reduce((n, [, v]) => n + v, 0);
  const repos: GithubQuotaRepo[] = [...names.values()].map((repo) => {
    const s = sample(repo);
    return {
      repo,
      mine: lower(repo.split("/")[0] ?? "") === lower(x.login),
      private: isPrivate(repo),
      minutes: x.usage ? round(minutesOf(repo)) : null,
      runs: s && !s.error ? s.total : null,
      failed: s?.failed ?? 0,
      sampled: s?.sampled ?? 0,
      avgMin: s && s.sampled > 0 ? round(s.wallMin / s.sampled) : null,
      ...(s?.error ? { error: s.error } : {}),
    };
  });
  repos.sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0) || (b.runs ?? 0) - (a.runs ?? 0) || a.repo.localeCompare(b.repo));
  const hours = Math.max(1, (Math.min(x.now, resetAt) - from) / HOUR_MS);
  return {
    at: x.now,
    login: x.login,
    month,
    resetAt,
    plan: x.plan,
    included: quota.minutes,
    used: used === null ? null : round(used),
    free: free === null ? null : round(free),
    level: githubQuotaLevel(used, quota.minutes),
    storageGb: gbHours === null ? null : round((gbHours / hours) * ROUND) / ROUND,
    includedStorageGb: quota.storageGb,
    paid: paid === null ? null : Math.round(paid * 100) / 100,
    days: [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, minutes]) => ({ date, minutes: round(minutes) })),
    repos: repos.slice(0, GITHUB_QUOTA_MAX_REPOS),
    needScope: x.needScope,
    auth: x.auth ?? null,
    billingError: x.billingError,
  };
}

/** 令牌种类 (#780): 按前缀认, 不按有没有 scopes 头猜; gh 命令行与 OAuth 应用给的是 gho_, 不是经典令牌。 */
export type GithubTokenKind = "classic" | "fine" | "oauth" | "app" | "unknown";
/** 令牌来源: 自己在 我的 → GitHub 绑定的, 或主人没绑定时兜底的部署 GITHUB_TOKEN。 */
export type GithubTokenSource = "bound" | "deploy";
export type GithubAuthLink = { label: string; url: string };
/** 读不到账单时的授权指引: 服务端认出种类与缺的权限, 两端照着画, 不各写一份。 */
export type GithubAuthHelp = { kind: GithubTokenKind; source: GithubTokenSource; title: string; steps: string[]; links: GithubAuthLink[] };

const TOKEN_PREFIX: [string, GithubTokenKind][] = [["github_pat_", "fine"], ["ghp_", "classic"], ["gho_", "oauth"], ["ghu_", "app"]];
export const githubTokenKind = (token: string): GithubTokenKind => TOKEN_PREFIX.find(([p]) => token.startsWith(p))?.[1] ?? "unknown";

/** 额度用到的权限: 经典 / OAuth 令牌的 scope, 细粒度令牌的权限 (GitHub 文档 "Get billing usage report for a user" 要 Plan 用户权限只读)。 */
export const GITHUB_QUOTA_SCOPES = { billing: "user", privateRepos: "repo" } as const;
export const GITHUB_QUOTA_FINE = { account: "Plan: Read-only", repo: "Actions: Read-only, Metadata: Read-only", access: "All repositories" } as const;
export const GITHUB_TOKEN_URLS = {
  classic: "https://github.com/settings/tokens",
  classicNew: "https://github.com/settings/tokens/new?scopes=repo,user&description=HX-AIOA",
  fine: "https://github.com/settings/personal-access-tokens",
  fineNew: "https://github.com/settings/personal-access-tokens/new",
} as const;

const KIND_TEXT: Record<GithubTokenKind, string> = {
  classic: "经典令牌 (ghp_)",
  fine: "细粒度令牌 (github_pat_)",
  oauth: "OAuth 令牌 (gho_, 多半来自 gh 命令行或某个 OAuth 应用)",
  app: "GitHub App 用户令牌 (ghu_)",
  unknown: "认不出种类的令牌",
};
const STEP_FINE = `细粒度令牌: Account permissions 里 ${GITHUB_QUOTA_FINE.account}; 要看私有仓库的运行, Repository access 选 ${GITHUB_QUOTA_FINE.access}, Repository permissions 里 ${GITHUB_QUOTA_FINE.repo}`;
const STEP_CLASSIC = `经典令牌: 勾 ${GITHUB_QUOTA_SCOPES.billing} (读账单分钟) 与 ${GITHUB_QUOTA_SCOPES.privateRepos} (私有仓库与它们的运行)`;
const STEP_BIND = "新令牌在 我的 → GitHub 粘贴绑定, 回到这里点 刷新";
const LINK_NEW_FINE = { label: "新建细粒度令牌", url: GITHUB_TOKEN_URLS.fineNew };
const LINK_NEW_CLASSIC = { label: "新建经典令牌 (已预勾 repo, user)", url: GITHUB_TOKEN_URLS.classicNew };

/** 按令牌种类与来源给一份补权限的步骤; missing 是缺的 scope (经典 / OAuth 能从响应头读出), 细粒度读不出时为空。 */
export function githubAuthHelp(kind: GithubTokenKind, source: GithubTokenSource, missing: string[]): GithubAuthHelp {
  const lack = missing.length ? missing.join(", ") : GITHUB_QUOTA_FINE.account;
  const head = source === "deploy" ? ["现在用的是部署配置的 GITHUB_TOKEN; 建议在 我的 → GitHub 绑定你自己的令牌, 或改部署里这个令牌的权限"] : [];
  const by: Record<GithubTokenKind, { title: string; steps: string[]; links: GithubAuthLink[] }> = {
    classic: {
      title: `${KIND_TEXT.classic} 缺 ${lack} 权限`,
      steps: ["打开经典令牌列表, 点这个令牌进去编辑", STEP_CLASSIC, "点 Update token 保存, 令牌本身不变, 回到这里点 刷新"],
      links: [{ label: "经典令牌列表", url: GITHUB_TOKEN_URLS.classic }],
    },
    fine: {
      title: `${KIND_TEXT.fine} 没给 ${GITHUB_QUOTA_FINE.account} 权限`,
      steps: ["打开细粒度令牌列表, 点这个令牌 → Edit", STEP_FINE, "保存 (令牌本身不变), 回到这里点 刷新"],
      links: [{ label: "细粒度令牌列表", url: GITHUB_TOKEN_URLS.fine }],
    },
    oauth: {
      title: `${KIND_TEXT.oauth} 缺 ${lack} 权限`,
      steps: [`gh 命令行的令牌: 运行 gh auth refresh -h github.com -s ${missing.join(",") || GITHUB_QUOTA_SCOPES.billing}, 再用 gh auth token 取出新令牌`, `或者自己新建一个令牌 (两种都行): ${STEP_FINE}; ${STEP_CLASSIC}`, STEP_BIND],
      links: [LINK_NEW_FINE, LINK_NEW_CLASSIC],
    },
    app: {
      title: `${KIND_TEXT.app} 没有 ${GITHUB_QUOTA_FINE.account} 权限`,
      steps: [`在这个 GitHub App 的设置里给账号权限 ${GITHUB_QUOTA_FINE.account} 并重新授权; 或者自己新建一个令牌: ${STEP_FINE}`, STEP_BIND],
      links: [LINK_NEW_FINE],
    },
    unknown: {
      title: `${KIND_TEXT.unknown}读不到账单`,
      steps: [`两种令牌都能用, 任选其一: ${STEP_FINE}; ${STEP_CLASSIC}`, STEP_BIND],
      links: [LINK_NEW_FINE, LINK_NEW_CLASSIC],
    },
  };
  const h = by[kind];
  return { kind, source, title: h.title, steps: [...head, ...h.steps], links: h.links };
}
