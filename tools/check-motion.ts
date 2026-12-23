import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// 动效令牌守卫 (#1107, docs/design/ui-spec/motion.md 第 1 节): 安卓的时长, 曲线与弹簧只从 kit Motion.kt 的 HxMotion 取 (琉璃皮的关键帧在 LiuliMotion.kt)。
// 禁止: Material 曲线 (FastOutSlowIn 一族), 已删的 Springs / AioaMotion / KitMotion, 裸 clickable (Material 水波, 与按压回弹不一致), 不带规格的 animateItem(); 棘轮: 别处手写的 spring(..), 字面量毫秒的 tween(..), 不带规格的 animateContentSize(), 只减不增; 不带规格的 animateItem() 禁止。
// pnpm run check:kit 跑它; 存量见 tools/motion-ratchet.json, 减少后跑 --write 更新。
const ROOTS = ["client/android/app/src/main/java", "client/android/app/src/pages/kotlin", "client/android/hxui/src/commonMain", "client/android/ui/src/commonMain", "client/android/gallery/src"];
const HOMES = [/\/(?:kit|hxui)\/Motion\.kt$/, /\/(?:kit|hxui)\/LiuliMotion\.kt$/, /\/(?:kit|hxui)\/KitTransitions\.kt$/];
const RATCHET = "tools/motion-ratchet.json";

type Rule = { id: string; re: RegExp; ban: boolean; why: string };
const RULES: Rule[] = [
  { id: "material-easing", re: /\b(FastOutSlowInEasing|LinearOutSlowInEasing|FastOutLinearInEasing)\b/g, ban: true, why: "Material 曲线, 用 HxMotion.easeOut 或弹簧" },
  { id: "legacy-token", re: /\b(Springs|AioaMotion|KitMotion)\./g, ban: true, why: "已并进 HxMotion" },
  { id: "raw-spring", re: /(?<![\w.])spring(<[^>]*>)?\(\s*(dampingRatio|stiffness|[\d.]+f)/g, ban: false, why: "弹簧用 HxMotion.press/snappy/smooth/page/bouncy/gentle" },
  { id: "raw-tween", re: /(?<![\w.])tween(<[^>]*>)?\(\s*(durationMillis\s*=\s*)?\d/g, ban: false, why: "时长用 HxMotion 的 fadeIn/fadeOut/color 或具名常量" },
  { id: "bare-clickable", re: /\.(clickable|combinedClickable)\s*(\{|\((?!\s*(remember\s*\{\s*MutableInteractionSource|source\b|interaction)))/g, ban: true, why: "裸 clickable 会出 Material 水波, 用 kitClickable (或 pressable / pointerTap); 只有不出反馈的遮罩 (第一个参数是 interactionSource, indication 为 null) 例外" },
  { id: "bare-animate-item", re: /\.animateItem\(\s*\)/g, ban: true, why: "列表项用 hxItem() (fadeIn + smooth 位置 + fadeOutFast)" },
  { id: "bare-content-size", re: /\.animateContentSize\(\s*\)/g, ban: false, why: "给规格: animateContentSize(HxMotion.smooth())" },
];

export function hits(text: string): Record<string, number> {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"])\/\/.*$/gm, "$1");
  const out: Record<string, number> = {};
  for (const r of RULES) {
    const n = (code.match(r.re) ?? []).length;
    if (n) out[r.id] = n;
  }
  return out;
}

const CASES: [string, string, number][] = [
  ["tween(240, easing = FastOutSlowInEasing)", "material-easing", 1],
  ["Springs.snappy()", "legacy-token", 1],
  ["HxMotion.snappy()", "legacy-token", 0],
  ["spring(dampingRatio = 0.9f, stiffness = 400f)", "raw-spring", 1],
  ["spring<Float>(0.8f, 300f)", "raw-spring", 1],
  ["HxMotion.spring(x)", "raw-spring", 0],
  ["tween(180)", "raw-tween", 1],
  ["tween(durationMillis = 300)", "raw-tween", 1],
  ["tween(HxMotion.FADE_IN_MS)", "raw-tween", 0],
  ["// tween(180) 注释里不算", "raw-tween", 0],
  ["Modifier.animateContentSize()", "bare-content-size", 1],
  ["Box(Modifier.animateItem()) {", "bare-animate-item", 1],
  ["Modifier.clickable { go() }", "bare-clickable", 1],
  ["x.combinedClickable(onLongClick = a) { b() }", "bare-clickable", 1],
  ["Modifier.clickable(onClick = f)", "bare-clickable", 1],
  ["Modifier.kitClickable { go() }", "bare-clickable", 0],
  ["Modifier.clickable(remember { MutableInteractionSource() }, null) {}", "bare-clickable", 0],
  [".clickable(source, null, enabled = e, onClick = f)", "bare-clickable", 0],
  ["Modifier.animateItem(liuliToggle(), liuliToggle(), liuliToggle())", "bare-animate-item", 0],
  ["Modifier.animateContentSize(HxMotion.smooth())", "bare-content-size", 0],
];

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (f !== "build") walk(p, out); }
    else if (f.endsWith(".kt") && !HOMES.some((re) => re.test(p))) out.push(p);
  }
  return out;
}

if (process.argv.includes("--self-test")) {
  for (const [text, id, n] of CASES) if ((hits(text)[id] ?? 0) !== n) throw new Error(`自测: ${id} 期望 ${n} 处: ${text}`);
  console.log(`动效令牌守卫自测通过: ${CASES.length} 条用例`);
}

const now: Record<string, Record<string, number>> = {};
const errs: string[] = [];
for (const root of ROOTS)
  for (const f of walk(root)) {
    const h = hits(readFileSync(f, "utf8"));
    for (const r of RULES) {
      const n = h[r.id];
      if (!n) continue;
      if (r.ban) errs.push(`${f}: ${r.id} ${n} 处 (${r.why})`);
      else (now[r.id] ??= {})[f] = n;
    }
  }

if (process.argv.includes("--write")) {
  writeFileSync(RATCHET, JSON.stringify({ 说明: "动效令牌棘轮 (#1107): 每条规则每个文件的存量, 只减不增; 规则见 tools/check-motion.ts", ...now }, null, 2) + "\n");
  console.log(`已写 ${RATCHET}`);
  process.exit(0);
}

const base = JSON.parse(readFileSync(RATCHET, "utf8")) as Record<string, Record<string, number> | string>;
let shrunk = 0;
for (const r of RULES.filter((x) => !x.ban)) {
  const was = (base[r.id] ?? {}) as Record<string, number>;
  for (const [f, n] of Object.entries(now[r.id] ?? {})) {
    const cap = was[f] ?? 0;
    if (n > cap) errs.push(`${f}: ${r.id} ${n} 处, 存量 ${cap} (${r.why})`);
  }
  for (const [f, cap] of Object.entries(was)) if ((now[r.id]?.[f] ?? 0) < cap) shrunk++;
}
if (errs.length) {
  console.error(`动效令牌核对失败 (${errs.length} 处, 见 docs/design/ui-spec/motion.md 第 1 节):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log(`动效令牌核对通过${shrunk ? `; ${shrunk} 处存量变少了, 跑 node --import tsx tools/check-motion.ts --write 收紧棘轮` : ""}`);
