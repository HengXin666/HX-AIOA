import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 反馈与复制守卫 (#549, docs/design/ui-spec/patterns/feedback.md): 操作结果只经 kitToast, 复制只经 KitCopy / kitCopy (安卓 rememberKitCopy, Compose 外 clipCopy);
// 页面里直接写剪贴板, 直接引 sonner / CopyField, 安卓系统 Toast 与旧 Capsule 都报错。pnpm run check:kit 跑它; --self-test 先自测规则。
const WEB = { roots: ["client/web/src"], skip: [/\/ui\/kit\/feedback\.tsx$/, /\.check\.tsx?$/] };
const ANDROID = {
  roots: ["client/android/app/src/main/java", "client/android/hxui/src/commonMain", "client/android/ui/src/commonMain", "client/android/gallery/src"],
  skip: [/\/(?:kit|hxui)\/KitFeedback\.kt$/, /\/ui\/Clip\.kt$/, /\/build\//],
};
const WEB_RULES: [RegExp, string][] = [
  [/navigator\.clipboard\.write|execCommand\(\s*["']copy["']/, "直接写剪贴板, 改用 kitCopy (菜单项) 或 KitCopy (按钮, 长文本 field)"],
  [/from\s+["'](sonner|@hx\/ui\/ui\/sonner)["']/, "直接引 sonner, 改用 kitToast / KitToaster"],
  [/from\s+["']@hx\/ui\/ui\/copy-field["']/, "直接用 HX-UI CopyField, 改用 KitCopy field"],
];
const ANDROID_RULES: [RegExp, string][] = [
  [/setPrimaryClip\(|LocalClipboardManager\.current/, "直接写剪贴板, Compose 里用 KitCopy / rememberKitCopy, Compose 外用 clipCopy (ui/Clip.kt)"],
  [/Toast\.makeText|import android\.widget\.Toast\b/, "系统 Toast, 改用 kitToast"],
  [/\bCapsule\.show\(|\bChatToast\(/, "旧的提示胶囊已删, 改用 kitToast"],
];
// 还没迁的旧写法, 迁走一处删一行 (迁移中 #535); 只准减不准增
const LEGACY: Record<string, number> = {};

export function hits(text: string, rules: [RegExp, string][]): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    for (const [re, why] of rules) if (re.test(line)) out.push(`${i + 1}: ${why}`);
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

if (process.argv.includes("--self-test")) {
  const cases: [string, [RegExp, string][], boolean][] = [
    ['void navigator.clipboard.writeText(t).then(() => toast.success("已复制"));', WEB_RULES, true],
    ['import { toast } from "sonner";', WEB_RULES, true],
    ['import { Toaster } from "@hx/ui/ui/sonner";', WEB_RULES, true],
    ['import { CopyField } from "@hx/ui/ui/copy-field";', WEB_RULES, true],
    ['document.execCommand("copy");', WEB_RULES, true],
    ['const t = await navigator.clipboard.readText();', WEB_RULES, false],
    ['void kitCopy(t, "邀请码已复制");', WEB_RULES, false],
    ['// 以前用 navigator.clipboard.writeText', WEB_RULES, false],
    ['context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(clip)', ANDROID_RULES, true],
    ['val clip = LocalClipboardManager.current', ANDROID_RULES, true],
    ['Toast.makeText(context, "已复制", Toast.LENGTH_SHORT).show()', ANDROID_RULES, true],
    ['Capsule.show("已复制")', ANDROID_RULES, true],
    ['val text = cm.primaryClip?.getItemAt(0)?.text', ANDROID_RULES, false],
    ['KitCopy(cred.line, field = true, label = "复制")', ANDROID_RULES, false],
  ];
  for (const [line, rules, bad] of cases) if (Boolean(hits(line, rules).length) !== bad) throw new Error(`自测: ${bad ? "该报的没报" : "不该报的报了"}: ${line}`);
}

const errs: string[] = [];
const scan = (scope: { roots: string[]; skip: RegExp[] }, ext: RegExp, rules: [RegExp, string][]) => {
  for (const root of scope.roots)
    for (const f of walk(root, ext, scope.skip)) {
      const h = hits(readFileSync(f, "utf8"), rules);
      if (h.length > (LEGACY[f] ?? 0)) errs.push(...h.map((x) => `${f}:${x}`));
    }
};
scan(WEB, /\.tsx?$/, WEB_RULES);
scan(ANDROID, /\.kt$/, ANDROID_RULES);
if (errs.length) {
  console.error(`反馈与复制核对失败 (${errs.length} 处, 见 docs/design/ui-spec/patterns/feedback.md):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log(`反馈与复制核对通过: toast 走 kitToast, 复制走 KitCopy; 迁移中 ${Object.values(LEGACY).reduce((a, b) => a + b, 0)} 处`);
