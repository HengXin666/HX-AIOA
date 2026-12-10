import {
  DM_PROJECT_ID,
  FIELD_CPU,
  FIELD_DISK,
  FIELD_MEM,
  FIELD_RX,
  FIELD_TEMP,
  FIELD_TX,
  PATH_CF_USAGE,
  PATH_GITHUB_ACTIVITY,
  PATH_GITHUB_DAILY,
  PATH_GITHUB_HEATMAP,
  PATH_GITHUB_REPOS,
  PATH_SETTINGS,
  type HostCard,
} from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { bellModel, dataLane } from "../../core/bell-model";
import { MOCK_BELL } from "../../core/bell-mock";
import { link } from "../../core/link";
import { MOCK_USERS } from "../../core/projects-mock";
import { resources } from "../../core/resources";
import { mockApi, mockSignIn } from "../dev/harness";
import { BellView } from "./Bell";
import { setBellTab, useBellTab } from "./use-bell";

// ?mock=bell&bell=collab|data: 顶栏右上的铃铛弹层 (#270), 假数据照需求例子; &quiet 一条告警都没有, &project 在项目里 (只列本项目告警, 这里是空态)
const params = new URLSearchParams(location.search);
const QUIET = params.has("quiet");
const MODEL = bellModel(QUIET ? { ...MOCK_BELL, items: [] } : MOCK_BELL);
const LANE = dataLane(MODEL.events, params.has("project") ? "j:product" : DM_PROJECT_ID, () => DM_PROJECT_ID);
const NOW = Date.now();
const DAY = 86_400_000;
const GIB = 1024 ** 3;
const WEEK_DAYS = 7;
const HEAT_WEEKS = 20;

const host = (subject: string, cpu: number, mem: number, disk: number, temp: number): HostCard => ({
  subject,
  online: true,
  seen: NOW,
  avail: 99.6,
  beats: "g".repeat(24),
  info: { hostname: subject, os: "Debian 12", arch: "x64", cores: 4, memTotal: 8 * GIB, diskTotal: 512 * GIB },
  last: { ts: NOW, values: { [FIELD_CPU]: cpu, [FIELD_MEM]: mem, [FIELD_DISK]: disk, [FIELD_TEMP]: temp, [FIELD_RX]: 420, [FIELD_TX]: 96 } },
});
const HOSTS = [host("nas-01", 36, 62, 71, 52), host("vps-1", 8, 41, 93, 41)];

const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
const heatDays = Array.from({ length: HEAT_WEEKS * WEEK_DAYS }, (_, i) => ({ date: ymd(NOW - (HEAT_WEEKS * WEEK_DAYS - 1 - i) * DAY), commits: (i * 7) % 11 > 5 ? (i * 13) % 9 : 0 }));
const day = (i: number, commits: number) => ({
  day: ymd(NOW - (13 - i) * DAY),
  start: NOW - (13 - i) * DAY,
  commits,
  pushes: 1,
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

mockApi(MOCK_USERS[0]!, (path) => {
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path.endsWith(PATH_GITHUB_REPOS)) return { repos: [repo("HX-AIOA", 3), repo("HX-UI", 1), repo("HX-Home", 0)], synced: true };
  if (path.endsWith(PATH_GITHUB_HEATMAP)) return { days: heatDays, updated: NOW, backfill: { done: true, repos: 3, pending: 0, oldest: "2021-03-02" } };
  if (path.endsWith(PATH_GITHUB_DAILY)) return { login: "HengXin666", days: [3, 5, 0, 8, 12, 6, 4, 9, 14, 7, 11, 5, 13, 6].map((c, i) => day(i, c)), openPrs: 4, openIssues: 9, streak: 6, syncedAt: NOW };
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
  return undefined;
});

async function boot(): Promise<void> {
  await mockSignIn();
  resources.attach();
  link.frames.emit({ t: "hosts", hosts: HOSTS });
  link.frames.emit({ t: "probes", subjects: HOSTS.map((h) => h.subject) });
}

export default function BellHarness() {
  const tab = useBellTab();
  const [ready, setReady] = useState(false);
  useEffect(() => void boot().then(() => setReady(true)), []);
  if (!ready) return null;
  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <h1 className="flex-1 text-sm font-medium">消息</h1>
        <BellView model={MODEL} lane={LANE} tab={tab} onTab={setBellTab} />
      </header>
    </div>
  );
}
