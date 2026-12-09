import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 弹窗与抽屉唯一入口 (#535 #536, 规范 docs/design/ui-spec/patterns/overlay-nav.md): 页面只用 KitOverlay, 不直接拼 Dialog / Sheet。
// 由 pnpm run check:kit 调用; --self-test 用埋好的正反例自测守卫本身。
const WEB_SCOPE = "client/web/src";
const ANDROID_SCOPE = "client/android/app/src";
export const OVERLAY_FILES = ["client/web/src/ui/kit/overlay.tsx"];
// 迁移中 #535: 迁到 KitOverlay 后删掉对应行; 只许删行或调小, 新文件不收
export const LEGACY: Record<string, number> = {
  "client/android/app/src/main/java/com/hengxin/aioa/ui/agents/AgentAccessUi.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/chat/AvatarCropper.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/chat/Bundle.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/chat/HtmlCard.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/chat/MailPeek.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/cloudagent/CaImageViewer.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/EventSheet.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/feed/FeedHtmlSheet.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/HomeSearch.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/report/ReportDialog.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/settings/CfUsagePage.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/settings/PluginShowcase.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/term/TerminalDialog.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/todo/TodoCompact.kt": 1,
  "client/web/src/ui/agent/gui/DirPicker.tsx": 1,
  "client/web/src/ui/agent/gui/FileFinder.tsx": 1,
  "client/web/src/ui/agent/gui/GitActions.tsx": 1,
  "client/web/src/ui/agent/gui/issue/IssuesPage.tsx": 1,
  "client/web/src/ui/agent/gui/Rewind.tsx": 1,
  "client/web/src/ui/agent/gui/ScriptEditor.tsx": 1,
  "client/web/src/ui/agent/gui/settings/ClientGuide.tsx": 1,
  "client/web/src/ui/chat/AgentPage.tsx": 1,
  "client/web/src/ui/chat/AvatarEdit.tsx": 1,
  "client/web/src/ui/chat/Favorites.tsx": 1,
  "client/web/src/ui/chat/info/avatar.tsx": 1,
  "client/web/src/ui/chat-list/dialogs.tsx": 1,
  "client/web/src/ui/chat/SenderEdit.tsx": 1,
  "client/web/src/ui/cloudagent/CloudAgentSpace.tsx": 1,
  "client/web/src/ui/cloudagent/Gateways.tsx": 1,
  "client/web/src/ui/cloudagent/ImageViewer.tsx": 1,
  "client/web/src/ui/drive/DriveDialogs.tsx": 1,
  "client/web/src/ui/drive/DriveGrants.tsx": 1,
  "client/web/src/ui/drive/Preview.tsx": 1,
  "client/web/src/ui/Inspector.tsx": 1,
  "client/web/src/ui/me/ctx/CtxFilters.tsx": 1,
  "client/web/src/ui/me/ctx/CtxMention.tsx": 1,
  "client/web/src/ui/me/plugins/AddSource.tsx": 1,
  "client/web/src/ui/me/plugins/Showcase.tsx": 1,
  "client/web/src/ui/MessageParts.tsx": 1,
  "client/web/src/ui/overview/EventSheet.tsx": 1,
  "client/web/src/ui/overview/gh/Picker.tsx": 1,
  "client/web/src/ui/people/PeoplePicker.tsx": 1,
  "client/web/src/ui/project/MoveChats.tsx": 1,
  "client/web/src/ui/project/NewProject.tsx": 1,
  "client/web/src/ui/project/parts.tsx": 1,
  "client/web/src/ui/resources/ProbeDialogs.tsx": 1,
  "client/web/src/ui/share/ShareSheet.tsx": 1,
  "client/web/src/ui/shell/IconPicker.tsx": 1,
  "client/web/src/ui/term/FileMenu.tsx": 1,
  "client/web/src/ui/term/TermPage.tsx": 1,
  "client/web/src/ui/todo/TodoEdit.tsx": 1,
  "client/web/src/ui/todo/TodoSheet.tsx": 1,

};

type Rule = [RegExp, string];
const WEB_RULES: Rule[] = [[/from\s+"@hx\/ui\/ui\/(dialog|sheet|drawer)"/g, "直接引 HX-UI Dialog / Sheet"]];
const KT_RULES: Rule[] = [
  [/^import androidx\.compose\.ui\.window\.Dialog$/gm, "直接用 compose Dialog"],
  [/\bGlassDialog\(/g, "直接用 GlassDialog"],
];
const FIX = "改用 KitOverlay, 见 docs/design/ui-spec/patterns/overlay-nav.md";

const stripComments = (t: string) => t.replace(/^\s*(\/\/|\*).*$/gm, "");
export function countHits(text: string, kt: boolean): { n: number; why: string[] } {
  const body = stripComments(text);
  const why: string[] = [];
  let n = 0;
  for (const [re, w] of kt ? KT_RULES : WEB_RULES) {
    const m = body.match(re)?.length ?? 0;
    if (m) (n += m), why.push(w);
  }
  return { n, why };
}

function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) {
      if (f !== "build" && f !== "node_modules") walk(p, ext, out);
    } else if (ext.test(f)) out.push(p);
  }
  return out;
}

export function check(files: [string, string][], legacy = LEGACY): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const [f, text] of files) {
    if (OVERLAY_FILES.includes(f)) continue;
    const { n, why } = countHits(text, f.endsWith(".kt"));
    if (!n) continue;
    seen.add(f);
    const cap = legacy[f] ?? 0;
    if (n > cap) errs.push(`${f}: 自拼弹窗 ${n} 处 (${why.join(", ")}), 存量 ${cap}; ${FIX}`);
    else if (n < cap) errs.push(`${f}: 自拼弹窗只剩 ${n} 处, 把 tools/check-overlays.ts LEGACY 里这行调成 ${n}`);
  }
  for (const f of Object.keys(legacy)) if (!seen.has(f)) errs.push(`${f}: 已经迁到 KitOverlay, 删掉 tools/check-overlays.ts LEGACY 里这一行`);
  return errs;
}

function selfTest(): void {
  const legacy = { "client/web/src/ui/old.tsx": 1 };
  const old: [string, string] = ["client/web/src/ui/old.tsx", 'import { Dialog } from "@hx/ui/ui/dialog";'];
  const cases: [string, [string, string][], number][] = [
    ["新文件引 Dialog 被拦", [["client/web/src/ui/a.tsx", 'import { Sheet } from "@hx/ui/ui/sheet";'], old], 1],
    ["安卓 compose Dialog 被拦", [["client/android/app/src/x/A.kt", "import androidx.compose.ui.window.Dialog\n"], old], 1],
    ["安卓 GlassDialog 被拦", [["client/android/app/src/x/B.kt", "GlassDialog(onDismiss) {}"], old], 1],
    ["DialogProperties 不算", [["client/android/app/src/x/C.kt", "import androidx.compose.ui.window.DialogProperties\n"], old], 0],
    ["KitOverlay 本身不拦", [[OVERLAY_FILES[0]!, 'import { Dialog } from "@hx/ui/ui/dialog";'], old], 0],
    ["存量迁完要删行", [["client/web/src/ui/old.tsx", "<KitOverlay />"]], 1],
    ["注释不算", [["client/web/src/ui/d.tsx", '// from "@hx/ui/ui/dialog"'], old], 0],
  ];
  const bad = cases.filter(([, files, want]) => check(files, legacy).length !== want).map(([name]) => name);
  if (bad.length) {
    console.error(`弹窗守卫自测失败: ${bad.join(", ")}`);
    process.exit(1);
  }
  console.log(`弹窗守卫自测通过: ${cases.length} 例`);
}

export const scan = () => [...walk(WEB_SCOPE, /\.tsx?$/), ...walk(ANDROID_SCOPE, /\.kt$/)].map((f) => [f, readFileSync(f, "utf8")] as [string, string]);

if (process.argv.includes("--self-test")) selfTest();
else if (process.argv.includes("--list")) {
  for (const [f, t] of scan()) if (!OVERLAY_FILES.includes(f)) { const { n } = countHits(t, f.endsWith(".kt")); if (n) console.log(`  "${f}": ${n},`); }
} else {
  const errs = check(scan());
  if (errs.length) {
    console.error(`弹窗核对失败 (${errs.length} 处):\n- ${errs.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`弹窗核对通过: 页面只经 KitOverlay, 存量 ${Object.keys(LEGACY).length} 个文件迁移中 (#535)`);
}
