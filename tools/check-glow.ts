import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 流光着色守卫 (#577, docs/design/ui-spec/patterns/glow.md): 光效与混合着色只经 KitGlow (Web kit/glow.tsx + index.css 的 .aioa-glow, 安卓 kit/KitGlow.kt)。
// 页面与别的件里写混合模式, 自造扫光 (不论叫什么名字: 渐变字 + 动画, keyframes 动 background-position, 动画渐变画笔写字), 用 HX-UI 自带的扫光都报错。
// pnpm run check:kit 跑它, 先 --self-test 自测规则; 一个文件的 Web 规则按整个文件判 "同时出现", 安卓按同一个函数判。
const WEB = { roots: ["client/web/src"], skip: [/\/ui\/kit\/glow\.tsx$/, /\.check\.tsx?$/] };
const ANDROID = {
  roots: ["client/android/app/src/main/java", "client/android/ui/src/commonMain", "client/android/gallery/src"],
  skip: [/\/kit\/KitGlow\.kt$/, /\/build\//],
};
// CSS 里只有 .aioa-glow 开头的规则块 (含 @keyframes aioa-glow-*) 能写混合模式与扫光动画
const GLOW_SELECTOR = /aioa-glow/;

type Kind = "web" | "css" | "kt";
type Rule = {
  re: RegExp;
  why: string;
  /** 同一范围 (Web 整个文件, 安卓同一个函数) 里这些都出现才算 */
  with?: RegExp[];
  /** 只在 CSS 的 @keyframes 块里算 */
  keyframes?: boolean;
  /** 白名单: 这一行的每个匹配都放行就不算 */
  allow?: Set<string>;
};

const ANIM_WEB = /\banimate-|@keyframes|\banimation(-name)?\s*:|\.animate\(|\banimate=\{|\buseAnimat/;
const ANIM_KT = /\b(rememberInfiniteTransition|animateFloat|Animatable|animate\w*AsState|withInfiniteAnimationFrame\w*|withFrameNanos|withFrameMillis)\b/;
const MIX = "直接写混合模式, 改用 KitGlow";
const SWEEP = "自造扫光 (渐变 + 动画), 改用 KitGlow";

export const WEB_RULES: Rule[] = [
  { re: /mix-blend-mode|mixBlendMode|\bmix-blend-[a-z]/, why: MIX },
  { re: /background-blend-mode|backgroundBlendMode|\bbg-blend-[a-z]/, why: MIX },
  { re: /@keyframes\s+[\w-]*(shimmer|sheen|shine|glint|glow|sweep)/i, why: SWEEP },
  { re: /background-position|backgroundPosition/, why: "keyframes 里动 background-position 就是扫光, 改用 KitGlow", keyframes: true },
  { re: /bg-clip-text|background-clip:\s*text|backgroundClip:\s*["'`]text|WebkitBackgroundClip|-webkit-background-clip:\s*text/, why: `渐变字加动画 = ${SWEEP}`, with: [ANIM_WEB] },
  { re: /backgroundPosition|bg-\[position|background-position/, why: `动画里动 background-position = ${SWEEP}`, with: [/\banimate=\{|\.animate\(|\buseAnimat/] },
  { re: /variant=["']shimmer["']/, why: "HX-UI 的 shimmer 按钮是另一套扫光, 改用 KitGlow 包住按钮" },
  { re: /\b(hx-shimmer-text|hx-btn-shimmer|animate-shimmer|ShimmerButton|WorkingIndicator)\b/, why: "HX-UI 自带的另一套扫光 (WorkingIndicator, hx-shimmer-text, ShimmerButton), 改用 KitGlow" },
];
// 安卓混合模式白名单: 只放行合成 (Porter-Duff) 类, 着色类 (Lighten, Screen, Overlay, Hardlight, Difference ...) 只在 KitGlow
const PD = ["Src", "SrcOver", "Dst", "DstOver", "Clear", "SrcIn", "DstIn", "SrcOut", "DstOut", "SrcAtop", "DstAtop", "Xor"];
export const ANDROID_RULES: Rule[] = [
  { re: /\bBlendMode\.(\w+)/g, why: "直接用着色类混合模式, 改用 Modifier.kitGlow / KitGlow (只放行 Porter-Duff 合成类)", allow: new Set(PD) },
  { re: /\bPorterDuff\.Mode\.(\w+)/g, why: "直接用着色类混合模式, 改用 Modifier.kitGlow / KitGlow", allow: new Set(PD.map((m) => m.replace(/(?<=.)([A-Z])/g, "_$1").toUpperCase())) },
  { re: /\bRuntimeShader\b|\bRuntimeEffect\b/, why: "自写着色器光效, 改用 Modifier.kitGlow / KitGlow" },
  { re: /fun\s+\w*(Shimmer|Sheen|Shine|Glint)\w*\(/, why: "自造扫光件, 改用 Modifier.kitGlow / KitGlow" },
  { re: /\bbrush\s*=/, why: `动画渐变画笔写字 = ${SWEEP}`, with: [/\b(TextStyle|SpanStyle)\s*\(/, ANIM_KT] },
];

const COMMENT = /^\s*(\/\/|\*|\/\*)/;

/** Web 与 CSS 整个文件一个范围; 安卓每个 fun 起一个范围 */
function scopes(lines: string[], kind: Kind): number[] {
  let s = 0;
  return lines.map((l) => (kind === "kt" && /\bfun\s/.test(l) && !COMMENT.test(l) ? ++s : s));
}

export function hits(text: string, rules: Rule[], kind: Kind): string[] {
  const lines = text.split("\n");
  const scope = scopes(lines, kind);
  const body = new Map<number, string>();
  lines.forEach((l, i) => { if (!COMMENT.test(l)) body.set(scope[i]!, `${body.get(scope[i]!) ?? ""}\n${l}`); });
  const out: string[] = [];
  let depth = 0;
  let block = "";
  lines.forEach((line, i) => {
    if (kind === "css" && depth === 0 && line.includes("{")) block = line;
    if (kind === "css") depth += (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0);
    if (COMMENT.test(line) || (kind === "css" && GLOW_SELECTOR.test(block))) return;
    for (const r of rules) {
      if (r.keyframes && !(kind === "css" && /@keyframes/.test(block))) continue;
      const ms = r.allow ? [...line.matchAll(r.re)] : line.match(r.re) ? [null] : [];
      if (!ms.length || (r.allow && ms.every((m) => r.allow!.has(m![1]!)))) continue;
      if (r.with && !r.with.every((w) => w.test(body.get(scope[i]!) ?? ""))) continue;
      out.push(`${i + 1}: ${r.why}`);
    }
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
  const KT_SWEEP = [
    "@Composable",
    "private fun GlowLabel(text: String, a: Color, b: Color) {",
    "    val x by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1000)))",
    "    BasicText(text, style = TextStyle(brush = Brush.horizontalGradient(listOf(a, b), startX = x)))",
    "}",
  ].join("\n");
  const KT_STATIC = "fun Title(t: String) {\n    BasicText(t, style = TextStyle(brush = Brush.linearGradient(cs)))\n}\n\nfun Spin() {\n    val r by rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(900)))\n}";
  // [写法, 规则, 种类, 该不该报]; 前半是盲审实跑漏报的反例 (#579), 后半是不该误报的正例
  const cases: [string, Rule[], Kind, boolean][] = [
    ['<span className="bg-gradient-to-r from-sky-500 to-pink-500 bg-clip-text text-transparent animate-[sweep_1.6s_linear_infinite]">思考中</span>', WEB_RULES, "web", true],
    ["@keyframes sweep {\n  to {\n    background-position: -200% 0;\n  }\n}", WEB_RULES, "css", true],
    ["@keyframes move { to { background-position: -200% 0 } }", WEB_RULES, "css", true],
    [".t {\n  background-clip: text;\n  animation: move 2s infinite;\n}", WEB_RULES, "css", true],
    ['const s = { WebkitBackgroundClip: "text", animation: "move 1s infinite" };', WEB_RULES, "web", true],
    [".x {\n  background-blend-mode: screen;\n}", WEB_RULES, "css", true],
    ['<div style={{ backgroundBlendMode: "lighten" }} />', WEB_RULES, "web", true],
    ['<div className="bg-blend-lighten" />', WEB_RULES, "web", true],
    ['<motion.span animate={{ backgroundPosition: ["0% 0", "200% 0"] }} />', WEB_RULES, "web", true],
    ['<WorkingIndicator label="思考中" />', WEB_RULES, "web", true],
    ['<span className="hx-shimmer-text">思考中</span>', WEB_RULES, "web", true],
    ['<div style={{ mixBlendMode: "lighten" }} />', WEB_RULES, "web", true],
    ['<span className="mix-blend-lighten" />', WEB_RULES, "web", true],
    [".logo {\n  mix-blend-mode: screen;\n}", WEB_RULES, "css", true],
    ["@keyframes my-shimmer {", WEB_RULES, "css", true],
    ['<Button variant="shimmer">升级</Button>', WEB_RULES, "web", true],
    ["drawRect(b, blendMode = BlendMode.Hardlight)", ANDROID_RULES, "kt", true],
    ["drawRect(b, blendMode = BlendMode.Softlight)", ANDROID_RULES, "kt", true],
    ["drawRect(b, blendMode = BlendMode.Difference)", ANDROID_RULES, "kt", true],
    ["drawRect(brush, blendMode = BlendMode.Lighten)", ANDROID_RULES, "kt", true],
    ["paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SCREEN)", ANDROID_RULES, "kt", true],
    [KT_SWEEP, ANDROID_RULES, "kt", true],
    ["val shader = RuntimeShader(SRC)", ANDROID_RULES, "kt", true],
    ["private fun ShimmerLabel(text: String) {", ANDROID_RULES, "kt", true],
    ['<span className="bg-gradient-to-r from-sky-500 to-pink-500 bg-clip-text text-transparent">静态渐变字</span>', WEB_RULES, "web", false],
    ["@keyframes spin {\n  to {\n    transform: rotate(360deg);\n  }\n}", WEB_RULES, "css", false],
    ['<div style={{ backgroundPosition: "center" }} className="animate-spin" />', WEB_RULES, "web", false],
    [".aioa-glow-band {\n  mix-blend-mode: lighten;\n}", WEB_RULES, "css", false],
    ["@keyframes aioa-glow-sweep {\n  to {\n    background-position: 0 0;\n  }\n}", WEB_RULES, "css", false],
    ['<KitGlow trigger="always">{label}</KitGlow>', WEB_RULES, "web", false],
    ["drawRect(c, blendMode = BlendMode.SrcOver)\ndrawRect(m, blendMode = BlendMode.DstIn)", ANDROID_RULES, "kt", false],
    ["paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)", ANDROID_RULES, "kt", false],
    [KT_STATIC, ANDROID_RULES, "kt", false],
    ["HxButtonVariant.Shimmer -> ButtonLook(c.accent, c.onAccent, null)", ANDROID_RULES, "kt", false],
    ["Row(Modifier.kitGlow(KitGlowTrigger.Once, n)) {", ANDROID_RULES, "kt", false],
  ];
  for (const [text, rules, kind, bad] of cases) if (Boolean(hits(text, rules, kind).length) !== bad) throw new Error(`自测: ${bad ? "该报的没报" : "不该报的报了"}: ${text}`);
  console.log(`流光着色守卫自测通过: ${cases.filter((c) => c[3]).length} 条反例都抓到, ${cases.filter((c) => !c[3]).length} 条正例不误报`);
}

const errs: string[] = [];
const scan = (scope: { roots: string[]; skip: RegExp[] }, ext: RegExp, rules: Rule[]) => {
  for (const root of scope.roots)
    for (const f of walk(root, ext, scope.skip)) errs.push(...hits(readFileSync(f, "utf8"), rules, f.endsWith(".css") ? "css" : f.endsWith(".kt") ? "kt" : "web").map((x) => `${f}:${x}`));
};
scan(WEB, /\.(tsx?|css)$/, WEB_RULES);
scan(ANDROID, /\.kt$/, ANDROID_RULES);
if (errs.length) {
  console.error(`流光着色核对失败 (${errs.length} 处, 见 docs/design/ui-spec/patterns/glow.md):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log("流光着色核对通过: 混合着色与扫光只在 KitGlow, 没有存量例外");
