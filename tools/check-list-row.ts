import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 列表行与设置项只有一种 (#535, docs/design/ui-spec/patterns/list-row.md): Web 一律 KitRow / KitRowGroup, 安卓一律 kit KitRow / KitRowGroup。
// 守两件事: Web 页面不直接拼 HX-UI Item 行; 安卓 App 页面不另写 *Row 组合函数 (自己拼 Row + 点击 + 内边距)。
// 还没迁的地方列在下面, 只减不增; 迁完一处就删一行。
const WEB_SRC = "client/web/src/ui";
const WEB_SKIP = [/\/ui\/kit\//, /\.harness\.tsx$/, /dev-harness/, /\/ui\/dev\//, /\.check\.tsx?$/];
const ANDROID_APP = "client/android/app/src/main/java/com/hengxin/aioa/ui";
const ITEM_IMPORT = /from "@hx\/ui\/ui\/item"/;
// 不是列表行的同名函数: 按钮排, 工具条, 表单行, 时间轴, 数据转换
const NOT_A_ROW = new Set(["AccessStepsRow", "KeyRow", "TrackRow", "PinnedRow", "InputRow", "NoteRow", "OptionRow"]);

const WEB_ALLOW = new Set([
  "client/web/src/ui/Inspector.tsx", // 迁移中 #535: 右栏公告卡与单聊对方, 行内结构特殊
  "client/web/src/ui/overview/Layers.tsx", // 迁移中 #535: 图层行带色块图标与悬停操作
  "client/web/src/ui/me/Prompts.tsx", // 迁移中 #535: 导航链接行 (Item asChild <a>)
  "client/web/src/ui/pview/ViewList.tsx", // 迁移中 #535: 插件链接行 (Item asChild <a>)
  "client/web/src/ui/pview/dev-harness.tsx", // 截图入口
  "client/web/src/ui/docker/DockerList.tsx", // 迁移中 #535: 选中态导航行
  "client/web/src/ui/docker/DockerDetail.tsx", // 迁移中 #535: 标签在上值在下的事实行, 归 KitFacts
  "client/web/src/ui/me/ctx/CtxPreview.tsx", // 迁移中 #535: 消息预览, 不是设置行
  "client/web/src/ui/chat/info/agents.tsx", // 迁移中 #535: Agent 卡片行 (AgentRow)
  "client/web/src/ui/chat-list/ProjectSwitch.tsx", // 迁移中 #535: 切换弹层的项目行, 带星标与选中态
  "client/web/src/ui/project/NewProject.tsx", // 迁移中 #535: 只用到 ItemGroup 容器
  "client/web/src/ui/shell/PageAlerts.tsx", // 迁移中 #535: 横幅通知卡, 不是列表行
]);
const ANDROID_ALLOW = new Set([
  // 迁移中 #535: 下面这些行还自己拼 Row, 迁到 KitRow 后删掉
  "GithubBranchBoard.kt:OpenBranchRow", "GithubPage.kt:RepoRow", "GithubRepoPage.kt:BranchRow", "GithubRepoPage.kt:RunRow", "OneRow.kt:OneRow",
  "OverviewPage.kt:LegacyRow", "chat/ActionSheet.kt:SheetRow", "chat/Bundle.kt:BundleLineRow", "chat/MailActions.kt:SheetRow", "chat/MailList.kt:SwipeRow",
  "chat/MailList.kt:ThreadRow", "chat/MailSheets.kt:AccountRow", "chat/Senders.kt:SheetRow", "cloudagent/CaAccountList.kt:AccountRow", "cloudagent/CaHxoa.kt:TokenRow",
  "feed/FeedPeek.kt:LinkRow", "feed/FeedTagsEditor.kt:TagRow", "settings/CfStorageSection.kt:QuotaRow", "settings/CfUsagePage.kt:UsageRow", "todo/TodoSheet.kt:FactRow",
]);

const read = (p: string) => readFileSync(p, "utf8");
function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, ext, out);
    else if (ext.test(f)) out.push(p);
  }
  return out;
}

/** 安卓: 文件里每个 @Composable fun XxxRow(...) 的函数体没用 KitRow 时记一条 "相对路径:函数名"。 */
export function ownRows(rel: string, src: string): string[] {
  const out: string[] = [];
  const re = /@Composable\s*\n(?:\s*@[^\n]*\n)*\s*(?:private |internal )?fun ([A-Z]\w*Row)\(/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (NOT_A_ROW.has(m[1]!)) continue;
    const end = src.indexOf("\n}\n", m.index);
    const body = src.slice(m.index, end < 0 ? undefined : end);
    if (!/\bKitRow\(|\b(NavRow|ActionRow|SwitchRow|InfoRow|MenuRow|ConvRow|SourceLine)\(/.test(body)) out.push(`${rel}:${m[1]}`);
  }
  return out;
}

function selfTest() {
  const bad = ownRows("x/A.kt", "@Composable\nprivate fun FooRow(a: Int) {\n    Row(Modifier.clickable {}) { Text(\"a\") }\n}\n");
  const good = ownRows("x/B.kt", "@Composable\nfun BarRow(a: Int) {\n    KitRow(\"a\")\n}\n");
  if (bad.length !== 1 || good.length !== 0) throw new Error(`列表行守卫自测失败: ${bad} / ${good}`);
}

selfTest();
const errs: string[] = [];
for (const f of walk(WEB_SRC, /\.tsx?$/)) {
  if (WEB_SKIP.some((re) => re.test(f)) || !ITEM_IMPORT.test(read(f))) continue;
  if (!WEB_ALLOW.has(f)) errs.push(`${f}: 直接用 HX-UI Item 拼列表行, 改用 KitRow / KitRowGroup (src/ui/kit)`);
}
const own = new Set<string>();
for (const f of walk(ANDROID_APP, /\.kt$/)) {
  for (const id of ownRows(f.slice(ANDROID_APP.length + 1), read(f))) own.add(id);
  if (/\bHomeRow\(/.test(read(f))) errs.push(`${f}: HomeRow 已并进 KitRow, 改用 KitRow`);
}
for (const id of own) if (!ANDROID_ALLOW.has(id)) errs.push(`${ANDROID_APP}/${id}: 自己拼的列表行, 改用 kit KitRow`);
for (const id of ANDROID_ALLOW) if (!own.has(id)) errs.push(`${id}: 已经迁到 KitRow (或删了), 从 tools/check-list-row.ts 的 ANDROID_ALLOW 删掉这一行`);
const stale = [...WEB_ALLOW].filter((f) => existsSync(f) && !ITEM_IMPORT.test(read(f)));
for (const f of stale) errs.push(`${f}: 已经不用 Item 了, 从 tools/check-list-row.ts 的 WEB_ALLOW 删掉这一行`);
if (errs.length) {
  console.error(`列表行核对失败 (${errs.length} 处, #535):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log(`列表行核对通过: 两端只有 KitRow 一种行; 迁移中 Web ${WEB_ALLOW.size} 个文件, 安卓 ${ANDROID_ALLOW.size} 个函数`);
