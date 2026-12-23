import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 安卓动效与按压一致 (#1107, docs/design/ui-spec/motion.md, 盘点 motion-audit.md):
// 1. 不用 Material 曲线 (FastOutSlowIn 等), 曲线与时长只取 Springs / AioaMotion / KitMotion。
// 2. 可点的东西用 kit kitClickable / pressable / pointerTap, 不写裸 clickable / combinedClickable (会出 Material 水波, 与别处的按压回弹不一致);
//    只有不出反馈的遮罩与吞点击层 (第一个参数是 interactionSource, indication 为 null) 例外。
// pnpm run check:kit 跑它, --self-test 先自测规则。
const ROOTS = ["client/android/app/src/main/java", "client/android/app/src/pages/kotlin", "client/android/ui/src/commonMain"];
const SKIP = [/\/build\//, /\/kit\/KitTransitions\.kt$/];

const RULES: [RegExp, string][] = [
  [/\b(FastOutSlowInEasing|LinearOutSlowInEasing|FastOutLinearInEasing)\b/, "Material 曲线: 改用 AioaMotion.easeOut 或 Springs / KitMotion 令牌"],
  [/\.(clickable|combinedClickable)\s*(\{|\((?!\s*(remember\s*\{\s*MutableInteractionSource|source\b|interaction)))/, "裸 clickable: 改用 kitClickable (或 pressable / pointerTap)"],
];

export function hits(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.trimStart().startsWith("import ") || line.trimStart().startsWith("//")) return;
    for (const [re, why] of RULES) if (re.test(line)) out.push(`${i + 1}: ${why}`);
  });
  return out;
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (f.endsWith(".kt") && !SKIP.some((re) => re.test(p))) out.push(p);
  }
  return out;
}

if (process.argv.includes("--self-test")) {
  const bad = ["Modifier.clickable { go() }", "x.combinedClickable(onLongClick = a) { b() }", "tween(200, easing = FastOutSlowInEasing)", "Modifier.clickable(onClick = f)"];
  const ok = ["Modifier.kitClickable { go() }", "Modifier.clickable(remember { MutableInteractionSource() }, null) {}", ".clickable(source, null, enabled = e, onClick = f)", "import androidx.compose.foundation.clickable", "tween(180, easing = AioaMotion.easeOut)"];
  const fail = [...bad.filter((s) => hits(s).length === 0).map((s) => `漏报: ${s}`), ...ok.filter((s) => hits(s).length > 0).map((s) => `误报: ${s}`)];
  if (fail.length) { console.error(fail.join("\n")); process.exit(1); }
  console.log("check-motion 自测通过");
} else {
  const errs: string[] = [];
  for (const root of ROOTS) for (const f of walk(root)) for (const h of hits(readFileSync(f, "utf8"))) errs.push(`${f}:${h}`);
  if (errs.length) { console.error(errs.join("\n")); console.error(`动效与按压守卫: ${errs.length} 处 (#1107)`); process.exit(1); }
  console.log("动效与按压守卫通过");
}
