import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 三态守卫 (#537, docs/design/ui-spec/patterns/states.md): 空 / 加载 / 出错只经 Kit 的 KitQuiet / KitLoading / KitError,
// 页面里不再写一行 "加载中" 文字, 不直接拼 HX-UI Empty / Skeleton, 安卓不再用已删的 Skeleton / BusEmpty。pnpm run check:kit 里跑。
const WEB = "client/web/src/ui";
const WEB_SKIP = [/\/kit\//, /\/ui\/dev\//, /dev-harness/, /dev-mock/, /\.harness\.tsx$/, /\.check\.tsx?$/];
const ANDROID = ["client/android/app/src/main/java", "client/android/ui/src/commonMain", "client/android/gallery/src"];
const LOADING_TEXT = /加载中|读取中|TXT_LOADING/;
type Rule = { re: RegExp; why: string; web: boolean };
const RULES: Rule[] = [
  { re: LOADING_TEXT, why: "一行 加载中 文字, 改用 KitLoading (骨架, 不留白)", web: true },
  { re: /from "@hx\/ui\/ui\/(empty|skeleton)"/, why: "直接拼 HX-UI Empty / Skeleton, 改用 KitQuiet / KitLoading / KitError", web: true },
  { re: /"[^"\n]*(加载中|读取中)[^"\n]*"/, why: "一行 加载中 文字, 改用 KitLoading (骨架, 不留白)", web: false },
  { re: /\b(Skeleton|BusEmpty)\(/, why: "已删的 Skeleton / BusEmpty, 改用 KitLoading / KitQuiet", web: false },
];

// 迁移中 #535: 还没迁的旧写法, 迁一个删一行, 只减不增
const ALLOW = new Set([
  // Web: 行内状态字 (按钮文字, 计数, 连接状态), 不是整块加载
  "client/web/src/ui/agent/gui/ConnStatus.tsx",
  "client/web/src/ui/agent/gui/FileFinder.tsx",
  "client/web/src/ui/agent/gui/Timeline.tsx",
  "client/web/src/ui/agent/gui/ModelPanel.tsx",
  "client/web/src/ui/cloudagent/AccountInfo.tsx",
  "client/web/src/ui/cloudagent/AccountMenu.tsx",
  "client/web/src/ui/chat/Favorites.tsx",
  "client/web/src/ui/drive/DriveDialogs.tsx",
  "client/web/src/ui/bell/DataStrip.tsx",
  // Web: 迁移中 #535
  "client/web/src/ui/agent/gui/Inbox.tsx",
  "client/web/src/ui/ChatList.tsx",
  "client/web/src/ui/docker/DockerLogs.tsx",
  "client/web/src/ui/cloudagent/ImageViewer.tsx",
  "client/web/src/ui/drive/Preview.tsx",
  // Web: 与内容同形的图表 / 详情骨架, 迁移中 #535
  "client/web/src/ui/me/plugins/Detail.tsx",
  "client/web/src/ui/me/Plugins.tsx",
  "client/web/src/ui/overview/Pulse.tsx",
  "client/web/src/ui/overview/Insights.tsx",
  "client/web/src/ui/overview/Server.tsx",
  "client/web/src/ui/overview/Rhythm.tsx",
  "client/web/src/ui/overview/gh/Branches.tsx",
  "client/web/src/ui/overview/gh/Repos.tsx",
  "client/web/src/ui/overview/gh/Today.tsx",
  "client/web/src/ui/overview/gh/Picker.tsx",
  "client/web/src/ui/overview/gh/Heat.tsx",
  "client/web/src/ui/overview/Bar3DLazy.tsx",
  "client/web/src/ui/overview/RepoBars.tsx",
  "client/web/src/ui/overview/DevTrend.tsx",
  "client/web/src/ui/agent/gui/workflow/RunDetail.tsx",
  "client/web/src/ui/agent/gui/workflow/DefEditor.tsx",
  "client/web/src/ui/agent/gui/issue/IssueDetail.tsx",
  "client/web/src/ui/agent/gui/issue/NamePicker.tsx",
  "client/web/src/ui/agent/gui/Terminal.tsx",
  "client/web/src/ui/agent/gui/settings/ClientGuide.tsx",
  "client/web/src/ui/AppGate.tsx",
  "client/web/src/ui/resources/CfTimeline.tsx",
  "client/web/src/ui/resources/CfUsage.tsx",
  "client/web/src/ui/resources/CfMore.tsx",
  "client/web/src/ui/term/TermPage.tsx",
  "client/web/src/ui/drive/DriveView.tsx",
  // 安卓: 行内状态字与进度, 迁移中 #535
  "client/android/app/src/main/java/com/hengxin/aioa/ui/docker/DockerLogs.kt",
  "client/android/app/src/main/java/com/hengxin/aioa/ui/GithubHistory.kt",
  "client/android/app/src/main/java/com/hengxin/aioa/ui/cloudagent/CaAccountInfo.kt",
  "client/android/app/src/main/java/com/hengxin/aioa/ui/settings/ConnectionPages.kt",
  "client/android/app/src/main/java/com/hengxin/aioa/ui/term/TermFiles.kt",
  "client/android/app/src/main/java/com/hengxin/aioa/ui/report/ConfigCounts.kt",
  "client/android/app/src/main/java/com/hengxin/aioa/ui/drive/DrivePreview.kt",
  "client/android/app/src/main/java/com/hengxin/aioa/ui/drive/DrivePage.kt",
]);

const comment = (line: string) => /^\s*(\/\/|\*|\/\*\*|\{\/\*)/.test(line);

export function hits(text: string, web: boolean): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    if (comment(line)) return;
    for (const r of RULES) if (r.web === web && r.re.test(line)) out.push(`${i + 1}: ${r.why}`);
  });
  return out;
}

function walk(dir: string, ext: RegExp, skip: RegExp[], out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, ext, skip, out);
    else if (ext.test(f) && !skip.some((re) => re.test(p))) out.push(p);
  }
  return out;
}

// 自测: 反例都要抓到, 正例 (Kit 件, 注释) 不误报
const BAD: [string, boolean][] = [
  ['<p className="text-xs">加载中</p>', true],
  ["<p>{TXT_LOADING}</p>", true],
  ['import { Skeleton } from "@hx/ui/ui/skeleton";', true],
  ['Text("加载中...", c.textSecondary, 13)', false],
  ["Skeleton()", false],
  ['BusEmpty("0", "都处理了")', false],
];
const GOOD: [string, boolean][] = [
  ["<KitLoading />", true],
  ["// 不闪 加载中", true],
  ["KitLoading(rows = 1)", false],
  ['/** 决定显示 "加载中" 还是空 */', false],
];
const self = [...BAD.filter(([t, w]) => !hits(t, w).length).map(([t]) => `漏报: ${t}`), ...GOOD.filter(([t, w]) => hits(t, w).length).map(([t]) => `误报: ${t}`)];

const errs: string[] = [...self];
const files = [...walk(WEB, /\.tsx?$/, WEB_SKIP).map((f) => [f, true] as const), ...ANDROID.flatMap((d) => walk(d, /\.kt$/, [/\/build\//]).map((f) => [f, false] as const))];
const stale: string[] = [];
for (const [f, web] of files) {
  const h = hits(readFileSync(f, "utf8"), web);
  if (ALLOW.has(f)) {
    if (!h.length) stale.push(f);
    continue;
  }
  for (const x of h) errs.push(`${f}:${x}`);
}
for (const f of stale) errs.push(`${f} 已迁完, 从 tools/check-states.ts 的 ALLOW 删掉这一行`);
if (errs.length) {
  console.error(`三态核对失败 (${errs.length} 处, 见 docs/design/ui-spec/patterns/states.md):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log(`三态核对通过: 自测 ${BAD.length + GOOD.length} 条, 迁移中 ${ALLOW.size} 个文件 (只减不增)`);
