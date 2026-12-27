import {
  FIELD_CPU,
  FIELD_DISK,
  FIELD_MEM,
  FIELD_RX,
  FIELD_TEMP,
  FIELD_TX,
  MOUNTS_POINT,
  GITHUB_PLUGIN,
  GITHUB_TODAY_MOUNT,
  PATH_CF_USAGE,
  PATH_GITHUB_ACTIVITY,
  PATH_GITHUB_BRANCHES,
  PATH_GITHUB_DAILY,
  PATH_GITHUB_HEATMAP,
  PATH_GITHUB_REPOS,
  PATH_GITHUB_QUOTA,
  PATH_GITHUB_SYNC,
  PATH_GITHUB_TREND,
  githubAuthHelp,
  githubQuotaOf,
  type GithubUsageItem,
  VIEW_VERSION,
  type HostCard,
  type PluginView,
  type SlotItem,
} from "@hx-aioa/protocol";
import { trendMock } from "./trend-mock";
import GH_PAGE_FX from "../../../../protocol/fixtures/plugin-view/github-page.json";

// 总览件 (设备, GitHub 今天, CF, 插件卡片) 的假数据: 铃铛与外壳截图 harness 共用 (#582); GitHub 今天是 github 插件的 overview.card (#1361), 界面取服务端单测出的样例
const NOW = Date.now();
const DAY = 86_400_000;
const GIB = 1024 ** 3;
const PINNED_KEY = "aioa.overview.cards";
const WEEK_DAYS = 7;
const HEAT_WEEKS = 20;
const DAILY_DAYS = 14;
// 提交热力与 GitHub 今天都是到今天为止连续 STREAK 天有动静, 前一天空着
const STREAK = 6;

const host = (subject: string, cpu: number, mem: number, disk: number, temp: number): HostCard => ({
  subject,
  online: true,
  seen: NOW,
  avail: 99.6,
  beats: "g".repeat(24),
  info: { hostname: subject, os: "Debian 12", arch: "x64", cores: 4, memTotal: 8 * GIB, diskTotal: 512 * GIB },
  last: { ts: NOW, values: { [FIELD_CPU]: cpu, [FIELD_MEM]: mem, [FIELD_DISK]: disk, [FIELD_TEMP]: temp, [FIELD_RX]: 420, [FIELD_TX]: 96 } },
});
// 本地日期, 与 Heat 按本机时区算 "今天" 一致
const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const heatCount = (back: number, i: number) => (back < STREAK ? 2 + (i % 5) : back === STREAK ? 0 : (i * 7) % 11 > 5 ? (i * 13) % 9 : 0);
const heatDays = Array.from({ length: HEAT_WEEKS * WEEK_DAYS }, (_, i) => {
  const back = HEAT_WEEKS * WEEK_DAYS - 1 - i;
  return { date: ymd(NOW - back * DAY), commits: heatCount(back, i) };
});
const dailyCommits = [3, 5, 0, 8, 12, 6, 4, 0, 14, 7, 11, 5, 13, 6];
const day = (i: number, commits: number) => ({
  day: ymd(NOW - (DAILY_DAYS - 1 - i) * DAY),
  start: NOW - (DAILY_DAYS - 1 - i) * DAY,
  commits,
  pushes: commits ? 1 : 0,
  prOpened: i % 3,
  prMerged: 0,
  prClosed: 0,
  issueOpened: 0,
  issueClosed: 0,
  reviews: 0,
  comments: 0,
});
const repo = (name: string, prs: number) => ({
  repo: `HengXin666/${name}`,
  url: `https://github.com/HengXin666/${name}`,
  stars: 3,
  openPrs: prs,
  openIssues: 2,
  ci: { status: "success" as const, workflow: "ci.yml", branch: "main", url: "", at: NOW - 3_600_000 },
});

export const MOCK_HOSTS = [host("nas-01", 36, 62, 71, 52), host("vps-1", 8, 41, 93, 41)];

const CARD_VIEW: PluginView = {
  v: VIEW_VERSION,
  nodes: [
    {
      t: "kv",
      items: [
        { label: "上次备份", value: "今天 03:00" },
        { label: "备份大小", value: "12.4 GB" },
        { label: "硬盘 SMART", value: "正常", tone: "success" },
      ],
    },
  ],
};
const CARD: SlotItem = { id: "demo.backup.card", slot: "overview.card", view: "card", title: "备份 (示例插件)", plugin: "demo.backup", view$: CARD_VIEW };

/** 勾选示例插件卡片 (总览插件卡片的勾选记在本机)。 */
export const pinMockCard = (): void => localStorage.setItem(PINNED_KEY, JSON.stringify([CARD.id]));

const TODAY: SlotItem = { id: GITHUB_TODAY_MOUNT, slot: "overview.card", view: GITHUB_TODAY_MOUNT, title: "GitHub 今天", icon: "github", plugin: GITHUB_PLUGIN, view$: GH_PAGE_FX.today as PluginView };

// GitHub 额度 (#766): 本月到今天每天几个私有仓库跑 CI, 合起来过 70% (警告色), 公开仓库不计费
const GH = "HengXin666";
const quotaUse = (repo: string, perDay: number, sku = "Actions Linux"): GithubUsageItem[] =>
  Array.from({ length: new Date(NOW).getUTCDate() }, (_, i) => ({
    date: `${new Date(NOW).toISOString().slice(0, 8)}${String(i + 1).padStart(2, "0")}T00:00:00Z`,
    product: "actions",
    sku,
    quantity: Math.round(perDay * (0.6 + ((i * 7) % 9) / 10)),
    unitType: "Minutes",
    netAmount: 0,
    repositoryName: `${GH}/${repo}`,
  }));
const noBilling = { used: null, free: null, paid: null, storageGb: null, level: "unknown", days: [], needScope: "user", auth: githubAuthHelp("oauth", "deploy", ["user"]) };
const scopeless = () => { const q = mockQuota(); return { ...q, ...noBilling, repos: q.repos.map((r) => ({ ...r, minutes: null })) }; };
const mockQuota = () =>
  githubQuotaOf({
    login: GH,
    now: NOW,
    plan: "free",
    usage: [...quotaUse("HX-AIOA", 120), ...quotaUse("hx-private-notes", 52), ...quotaUse("HX-CF-Drive", 22), ...quotaUse("hx-mac-build", 1.2, "Actions macOS 3-core")],
    privateRepos: [`${GH}/hx-private-notes`, `${GH}/HX-CF-Drive`, `${GH}/hx-mac-build`],
    samples: [
      { repo: `${GH}/HX-AIOA`, private: false, total: 1284, sampled: 100, failed: 9, wallMin: 712 },
      { repo: `${GH}/hx-private-notes`, private: true, total: 211, sampled: 100, failed: 3, wallMin: 386 },
      { repo: `${GH}/HX-CF-Drive`, private: true, total: 96, sampled: 96, failed: 12, wallMin: 401 },
      { repo: "lolioa/HX-UI", private: false, total: 64, sampled: 64, failed: 1, wallMin: 210 },
    ],
    needScope: null,
    billingError: null,
  });

/** 总览件用到的接口; 别的返回 undefined 交给调用方。 */
/** 总览件用到的接口; 别的返回 undefined 交给调用方。 */
// 资源子项 (#1359): 主机, GitHub, 网盘三个插件清单里的 res.nav 挂载
const RES_MOUNTS = [
  ["hengxin666.hosts", "hosts", "res.hosts", "主机", 10],
  ["hengxin666.github", "nav", "res.gh", "GitHub", 30],
  ["hengxin666.drive", "drive", "res.drive", "网盘", 40],
  ["hengxin666.hosts", "term", "res.term", "终端", 50],
  ["hengxin666.hosts", "docker", "res.docker", "Docker", 60],
].map(([plugin, id, host, title, order]) => ({ id: `${plugin}.${id}`, slot: "res.nav", host, title, order, plugin }));

export function overviewRoute(path: string, only?: string | null): unknown {
  if (path.endsWith(PATH_GITHUB_REPOS)) return { repos: [repo("HX-AIOA", 3), repo("HX-UI", 1), repo("HX-Home", 0)], synced: true };
  if (path.endsWith(PATH_GITHUB_HEATMAP)) return { days: heatDays, updated: NOW, backfill: { done: true, repos: 3, pending: 0, oldest: "2021-03-02" } };
  if (path.endsWith(PATH_GITHUB_DAILY)) return { login: "HengXin666", days: dailyCommits.map((c, i) => day(i, c)), openPrs: 4, openIssues: 9, streak: STREAK, syncedAt: NOW };
  if (path.split("?")[0]!.endsWith(PATH_GITHUB_TREND)) return trendMock(new URLSearchParams(location.search).get("ghsync"));
  if (path.endsWith(PATH_GITHUB_SYNC)) return { ok: true, repos: 3 };
  if (path.endsWith(PATH_GITHUB_BRANCHES)) return { at: NOW, days: 30, repos: [] };
  if (path.split("?")[0]!.endsWith(PATH_GITHUB_QUOTA)) return location.search.includes("ghscope") ? scopeless() : mockQuota();
  if (path.endsWith(PATH_GITHUB_ACTIVITY))
    return {
      login: "HengXin666",
      since: NOW - DAY,
      until: NOW,
      items: [
        { id: "a1", ts: NOW - 20 * 60_000, kind: "push", repo: "HengXin666/HX-AIOA", title: "推送 3 个提交到 main", url: "" },
        { id: "a2", ts: NOW - 90 * 60_000, kind: "pr", repo: "HengXin666/HX-UI", title: "PR #88 已合并", url: "" },
      ],
      stats: { pushes: 4, commits: 11, prs: 2, issues: 1, comments: 3, repos: 2 },
    };
  if (path.endsWith(PATH_CF_USAGE))
    return {
      configured: true,
      at: NOW - 6 * 60_000,
      items: [
        { key: "req", label: "Workers 请求", used: 41_000, limit: 100_000, unit: "次" },
        { key: "dow", label: "DO 写入", used: 63_000, limit: 100_000, unit: "行" },
        { key: "kvr", label: "KV 读", used: 12_000, limit: 100_000, unit: "次" },
      ],
    };
  if (path.endsWith(`/plugin-contrib/${MOUNTS_POINT}`)) return { items: [{ ...CARD, view$: undefined }, { ...TODAY, view$: undefined }, ...RES_MOUNTS] };
  // 铃铛按 only 只要 GitHub 今天, 总览插件卡片只要勾选的示例卡
  if (path.includes("/plugin-slot/overview.card")) return { slot: CARD.slot, items: only === GITHUB_TODAY_MOUNT ? [TODAY] : [CARD] };
  if (path.includes(`/plugin-view/${CARD.plugin}`)) return CARD_VIEW;
  if (path.includes(`/plugin-view/${GITHUB_PLUGIN}`)) return TODAY.view$;
  return undefined;
}
