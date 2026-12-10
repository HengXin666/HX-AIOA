import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 流光着色守卫 (#577, docs/design/ui-spec/patterns/glow.md): 光效与混合着色只经 KitGlow (Web kit/glow.tsx + index.css 的 .aioa-glow, 安卓 kit/KitGlow.kt);
// 页面与别的件里直接写混合模式, 自造 shimmer / sheen 扫光, 用 HX-UI 的 shimmer 按钮都报错。pnpm run check:kit 跑它; --self-test 先自测规则。
const WEB = { roots: ["client/web/src"], skip: [/\/ui\/kit\/glow\.tsx$/, /\.check\.tsx?$/] };
const ANDROID = {
  roots: ["client/android/app/src/main/java", "client/android/ui/src/commonMain", "client/android/gallery/src"],
  skip: [/\/kit\/KitGlow\.kt$/, /\/build\//],
};
// CSS 里只有 .aioa-glow 开头的规则块能写混合模式与扫光动画
const GLOW_SELECTOR = /aioa-glow/;
const WEB_RULES: [RegExp, string][] = [
  [/mix-blend-mode|mixBlendMode|\bmix-blend-[a-z]/, "直接写混合模式, 改用 KitGlow"],
  [/@keyframes\s+[\w-]*(shimmer|sheen|shine|glint|glow)/i, "自造扫光动画, 改用 KitGlow"],
  [/variant=["']shimmer["']/, "HX-UI 的 shimmer 按钮是另一套扫光, 改用 KitGlow 包住按钮"],
];
const ANDROID_RULES: [RegExp, string][] = [
  [/BlendMode\.(Lighten|Darken|Screen|Overlay|ColorDodge|ColorBurn|Plus|Multiply)\b/, "直接用混合模式着色, 改用 Modifier.kitGlow / KitGlow"],
  [/\bRuntimeShader\b|\bRuntimeEffect\b/, "自写着色器光效, 改用 Modifier.kitGlow / KitGlow"],
  [/fun\s+\w*(Shimmer|Sheen|Shine|Glint)\w*\(/, "自造扫光件, 改用 Modifier.kitGlow / KitGlow"],
];
// 还没迁的旧写法, 迁走一处删一行; 只准减不准增
const LEGACY: Record<string, number> = {
  // 思考中文字的画笔高光 (不是染色), 迁到 KitGlow 会改它的样子, 跟进见 #577
  "client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit/ChatBubble.kt": 1,
};

export function hits(text: string, rules: [RegExp, string][], css = false): string[] {
  const out: string[] = [];
  let depth = 0;
  let block = "";
  text.split("\n").forEach((line, i) => {
    if (css && depth === 0 && line.includes("{")) block = line;
    if (css) depth += (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0);
    if (/^\s*(\/\/|\*|\/\*)/.test(line) || (css && GLOW_SELECTOR.test(block))) return;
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
  const cases: [string, [RegExp, string][], boolean, boolean][] = [
    ['<div style={{ mixBlendMode: "lighten" }} />', WEB_RULES, false, true],
    ['<span className="mix-blend-lighten" />', WEB_RULES, false, true],
    [".logo {\n  mix-blend-mode: screen;\n}", WEB_RULES, true, true],
    ["@keyframes my-shimmer {", WEB_RULES, true, true],
    ['<Button variant="shimmer">升级</Button>', WEB_RULES, false, true],
    [".aioa-glow-band {\n  mix-blend-mode: lighten;\n}", WEB_RULES, true, false],
    [".dark .aioa-glow-band {\n  mix-blend-mode: darken;\n}", WEB_RULES, true, false],
    ['<KitGlow trigger="hover">{stack}</KitGlow>', WEB_RULES, false, false],
    ["drawRect(brush, blendMode = BlendMode.Lighten)", ANDROID_RULES, false, true],
    ["val shader = RuntimeShader(SRC)", ANDROID_RULES, false, true],
    ["private fun ShimmerLabel(text: String) {", ANDROID_RULES, false, true],
    ["drawRect(c, blendMode = BlendMode.SrcOver)", ANDROID_RULES, false, false],
    ["HxButtonVariant.Shimmer -> ButtonLook(c.accent, c.onAccent, null)", ANDROID_RULES, false, false],
    ["Row(Modifier.kitGlow(KitGlowTrigger.Once, n)) {", ANDROID_RULES, false, false],
  ];
  for (const [text, rules, css, bad] of cases) if (Boolean(hits(text, rules, css).length) !== bad) throw new Error(`自测: ${bad ? "该报的没报" : "不该报的报了"}: ${text}`);
}

const errs: string[] = [];
const scan = (scope: { roots: string[]; skip: RegExp[] }, ext: RegExp, rules: [RegExp, string][]) => {
  for (const root of scope.roots)
    for (const f of walk(root, ext, scope.skip)) {
      const h = hits(readFileSync(f, "utf8"), rules, f.endsWith(".css"));
      if (h.length > (LEGACY[f] ?? 0)) errs.push(...h.map((x) => `${f}:${x}`));
    }
};
scan(WEB, /\.(tsx?|css)$/, WEB_RULES);
scan(ANDROID, /\.kt$/, ANDROID_RULES);
if (errs.length) {
  console.error(`流光着色核对失败 (${errs.length} 处, 见 docs/design/ui-spec/patterns/glow.md):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log(`流光着色核对通过: 混合着色与扫光只在 KitGlow; 迁移中 ${Object.values(LEGACY).reduce((a, b) => a + b, 0)} 处`);
