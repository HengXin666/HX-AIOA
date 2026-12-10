import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 流光着色守卫 (#577, docs/design/ui-spec/patterns/glow.md): 光效与混合着色只经 KitGlow (Web kit/glow.tsx + index.css 的 .aioa-glow, 安卓 kit/KitGlow.kt)。
// 页面与别的件里写混合模式, 自造扫光 (不论叫什么: 渐变 + 动画, keyframes 动 background-position / mask-position / 变量, 动画渐变画笔), 用 HX-UI 自带的扫光都报错。
// pnpm run check:kit 跑它, 先 --self-test 自测规则; CSS 按规则块判, TSX 按行 (少数按文件) 判, 安卓按同一个函数判。
const WEB = { roots: ["client/web/src"], skip: [/\/ui\/kit\/glow\.tsx$/, /\.check\.tsx?$/] };
const ANDROID = {
  roots: ["client/android/app/src/main/java", "client/android/ui/src/commonMain", "client/android/gallery/src"],
  skip: [/\/kit\/KitGlow\.kt$/, /\/build\//],
};
// 只有 client/web/src/index.css 里选择器都以 .aioa-glow / .aioa-glow-clip / .aioa-glow-band 开头的块, 与 @keyframes aioa-glow-* 能写混合模式与扫光动画
const GLOW_CSS = "client/web/src/index.css";
const GLOW_SEL = /^\.aioa-glow(-clip|-band)?(?![\w-])/;
const GLOW_KEYFRAMES = /^@keyframes\s+aioa-glow-/;

type Kind = "web" | "css" | "kt";
type Rule = {
  re: RegExp;
  why: string;
  /** 同一范围 (Web 整个文件, 安卓同一个函数) 里这些都出现才算 */
  with?: RegExp[];
  /** with 只看这一行 */
  line?: boolean;
  /** 白名单: 这一行的每个匹配都放行就不算 */
  allow?: Set<string>;
};

const MIX = "直接写混合模式, 改用 KitGlow";
const SWEEP = "自造扫光 (渐变 + 动画), 改用 KitGlow";
const ANIM_WEB = /\banimate-|@keyframes|\banimation(-name)?\s*:|\.animate\(|\banimate=\{|\buseAnimat/;
const ANIM_LINE = /\banimate-|\.animate\(|\banimate=\{|\banimation(Name)?\s*:/;
// 整个文件: 渐变 (conic 是旋转环, 不算, #581) 与 JS 动画或 animation 属性同在; animate- 类名不算, 静态渐变 + 别处转圈不误报
const GRAD_FILE = /(?<!conic-)gradient\(|bg-gradient-to-|Gradient\(/;
const ANIM_FILE = /\banimate=\{|\.animate\(|\banimation(Name)?\s*:/;
const SMIL = /<(animate|animateTransform|animateMotion|set)\b(?![\w-])/;
const ANIM_KT = /\b(rememberInfiniteTransition|updateTransition|animate\w*|Animatable|withInfiniteAnimationFrame\w*|withFrameNanos|withFrameMillis)\b/;
const BRUSH_KT = /\bBrush\.(Companion\.)?(linear|horizontal|vertical|radial)Gradient\b|\b(Linear|Radial)GradientShader\b|\b(android\.graphics\.)?(Linear|Radial)Gradient\(/;
const CLIP_TEXT = /bg-clip-text|background-clip:\s*text|backgroundClip:\s*["'`]text|WebkitBackgroundClip|-webkit-background-clip:\s*text/;
const SWEEP_NAME = /^@keyframes\s+[\w-]*(shimmer|sheen|shine|glint|glow|sweep)/i;

export const WEB_RULES: Rule[] = [
  { re: /mix-blend-mode|mixBlendMode|\bmix-blend-[a-z]/, why: MIX },
  { re: /background-blend-mode|backgroundBlendMode|\bbg-blend-[a-z]/, why: MIX },
  { re: /\bglobalCompositeOperation\b/, why: `canvas 合成模式 = ${MIX}` },
  { re: /<feBlend\b/, why: `SVG feBlend = ${MIX}` },
  { re: /<(animate|animateTransform|animateMotion|set)\s[^>]*attributeName/, why: `SVG <animate*> 动渐变 = ${SWEEP}` },
  { re: SMIL, why: `SVG <animate*> 动渐变 = ${SWEEP}`, with: [/[Gg]radient/] },
  { re: /@keyframes\s+[\w-]*(shimmer|sheen|shine|glint|glow|sweep)/i, why: SWEEP },
  { re: /gradient|bg-gradient-to-/, why: SWEEP, with: [ANIM_LINE], line: true },
  { re: GRAD_FILE, why: `同一文件里渐变加动画 = ${SWEEP}`, with: [ANIM_FILE] },
  { re: /\baioa-glow\b|\bdata-look\b/, why: "手写 KitGlow 的类名或 data-look 绕开组件, 改用 <KitGlow>" },
  { re: CLIP_TEXT, why: `渐变字加动画 = ${SWEEP}`, with: [ANIM_WEB] },
  { re: /backgroundPosition|bg-\[position|background-position/, why: `动画里动 background-position = ${SWEEP}`, with: [/\banimate=\{|\.animate\(|\buseAnimat/] },
  { re: /variant=["']shimmer["']/, why: "HX-UI 的 shimmer 按钮是另一套扫光, 改用 KitGlow 包住按钮" },
  { re: /\b(hx-shimmer-text|hx-btn-shimmer|animate-shimmer|ShimmerButton|WorkingIndicator)\b/, why: "HX-UI 自带的另一套扫光 (WorkingIndicator, hx-shimmer-text, ShimmerButton), 改用 KitGlow" },
];
// 安卓混合模式白名单: 只放行合成 (Porter-Duff) 类, 着色类 (Lighten, Screen, Overlay, Hardlight, Difference ...) 只在 KitGlow
const PD = ["Src", "SrcOver", "Dst", "DstOver", "Clear", "SrcIn", "DstIn", "SrcOut", "DstOut", "SrcAtop", "DstAtop", "Xor"];
export const ANDROID_RULES: Rule[] = [
  { re: /\bBlendMode\.(\w+)/g, why: "直接用着色类混合模式, 改用 Modifier.kitGlow / KitGlow (只放行 Porter-Duff 合成类)", allow: new Set(PD) },
  { re: /\bPorterDuff\.Mode\.(\w+)/g, why: "直接用着色类混合模式, 改用 Modifier.kitGlow / KitGlow", allow: new Set(PD.map((m) => m.replace(/(?<=.)([A-Z])/g, "_$1").toUpperCase())) },
  { re: /\b(BlendMode|PorterDuff\.Mode)\s+as\s+\w/, why: "给混合模式起别名绕过白名单, 改用 Modifier.kitGlow / KitGlow" },
  { re: /\bRuntimeShader\b|\bRuntimeEffect\b/, why: "自写着色器光效, 改用 Modifier.kitGlow / KitGlow" },
  { re: /fun\s+[\w.]*(Shimmer|Sheen|Shine|Glint)\w*\(/, why: "自造扫光件, 改用 Modifier.kitGlow / KitGlow" },
  { re: BRUSH_KT, why: `动画渐变画笔 = ${SWEEP}`, with: [ANIM_KT] },
  { re: /\bPlaceholderHighlight\.shimmer\b|\.shimmer\(\)/, why: "第三方扫光 (placeholder shimmer), 改用 Modifier.kitGlow / KitGlow" },
];

const COMMENT = /^\s*(\/\/|\*|\/\*)/;

/** Web 整个文件一个范围; 安卓每个 fun 起一个范围 */
function scopes(lines: string[], kind: Kind): number[] {
  let s = 0;
  return lines.map((l) => (kind === "kt" && /\bfun\s/.test(l) && !COMMENT.test(l) ? ++s : s));
}

function lineHits(text: string, rules: Rule[], kind: Kind): string[] {
  const lines = text.split("\n");
  const scope = scopes(lines, kind);
  const body = new Map<number, string>();
  lines.forEach((l, i) => { if (!COMMENT.test(l)) body.set(scope[i]!, `${body.get(scope[i]!) ?? ""}\n${l}`); });
  const out: string[] = [];
  lines.forEach((line, i) => {
    if (COMMENT.test(line)) return;
    for (const r of rules) {
      const ms = r.allow ? [...line.matchAll(r.re)] : line.match(r.re) ? [null] : [];
      if (!ms.length || (r.allow && ms.every((m) => r.allow!.has(m![1]!)))) continue;
      const where = r.line ? line : (body.get(scope[i]!) ?? "");
      if (r.with && !r.with.every((w) => w.test(where))) continue;
      out.push(`${i + 1}: ${r.why}`);
    }
  });
  return out;
}

type CssBlock = { stack: string[]; line: number; body: string };
type CssDecl = { text: string; line: number; stack: string[] };

/** 去掉注释后按 { ; } 切出规则块与声明, 每个带外层的块头 (选择器或 at-rule) */
export function parseCss(src: string): { blocks: CssBlock[]; decls: CssDecl[] } {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const stack: { header: string; line: number; body: string }[] = [];
  const blocks: CssBlock[] = [];
  const decls: CssDecl[] = [];
  let buf = "";
  let at = 1;
  let line = 1;
  for (const ch of text) {
    if (ch === "{") {
      stack.push({ header: buf.trim().replace(/\s+/g, " "), line: at, body: "" });
      buf = "";
    } else if (ch === ";" || ch === "}") {
      if (buf.trim()) {
        decls.push({ text: buf.trim(), line: at, stack: stack.map((s) => s.header) });
        if (stack.length) stack[stack.length - 1]!.body += `${buf.trim()};`;
      }
      buf = "";
      const b = ch === "}" ? stack.pop() : undefined;
      if (b) blocks.push({ stack: [...stack.map((s) => s.header), b.header], line: b.line, body: b.body });
    } else {
      if (!buf.trim()) at = line;
      buf += ch;
    }
    if (ch === "\n") line++;
  }
  return { blocks, decls };
}

/** 只有 client/web/src/index.css 放行: 在 @keyframes aioa-glow-* 里, 或最里层的选择器 (at-rule 往里看) 每一个都以 KitGlow 的三个类之一开头 */
export function glowOnly(stack: string[], file: string): boolean {
  if (file.replace(/\\/g, "/").replace(/^\.\//, "") !== GLOW_CSS) return false;
  const kf = stack.find((h) => h.startsWith("@keyframes"));
  if (kf) return GLOW_KEYFRAMES.test(kf);
  const sel = [...stack].reverse().find((h) => !h.startsWith("@"));
  return !!sel && sel.split(",").every((s) => GLOW_SEL.test(s.trim()));
}

function cssHits(src: string, file: string): string[] {
  const { blocks, decls } = parseCss(src);
  const anyAnim = /@keyframes|\banimation(-name)?\s*:/.test(src.replace(/\/\*[\s\S]*?\*\//g, ""));
  const out: string[] = [];
  for (const d of decls) {
    if (glowOnly(d.stack, file)) continue;
    if (/^(mix-blend-mode|background-blend-mode)\s*:/.test(d.text)) out.push(`${d.line}: ${MIX}`);
    const kf = d.stack.some((h) => h.startsWith("@keyframes"));
    if (kf && /^((background-position|-webkit-mask-position|mask-position)(-[xy])?|--[\w-]+)\s*:/.test(d.text)) out.push(`${d.line}: keyframes 里动 background-position / mask-position / 变量就是扫光, 改用 KitGlow`);
  }
  for (const b of blocks) {
    if (glowOnly(b.stack, file)) continue;
    const head = b.stack[b.stack.length - 1]!;
    if (SWEEP_NAME.test(head)) out.push(`${b.line}: ${SWEEP}`);
    const anim = /\banimation(-name)?\s*:/.test(b.body);
    if (/gradient\(/.test(b.body) && anim) out.push(`${b.line}: 同一块里渐变加动画 = ${SWEEP}`);
    if (CLIP_TEXT.test(b.body) && (anim || anyAnim)) out.push(`${b.line}: 渐变字加动画 = ${SWEEP}`);
  }
  return out;
}

export function hits(text: string, kind: Kind, file = ""): string[] {
  if (kind === "css") return cssHits(text, file);
  return lineHits(text, kind === "kt" ? ANDROID_RULES : WEB_RULES, kind);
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
  const IDX = "client/web/src/index.css";
  const KT_SWEEP = [
    "@Composable",
    "private fun GlowLabel(text: String, a: Color, b: Color) {",
    "    val x by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1000)))",
    "    BasicText(text, style = TextStyle(brush = Brush.horizontalGradient(listOf(a, b), startX = x)))",
    "}",
  ].join("\n");
  const KT_SPARKLE = [
    "fun Modifier.sparkle(): Modifier = composed {",
    "    val x by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1600)))",
    "    drawWithContent {",
    "        drawContent()",
    "        drawRect(Brush.linearGradient(cs, start = Offset(x * size.width, 0f), end = Offset(x * size.width + 80f, 0f)), blendMode = BlendMode.SrcAtop)",
    "    }",
    "}",
  ].join("\n");
  const KT_SKELETON = "@Composable\nfun Skeleton() {\n    val x by animateFloatAsState(if (on) 1f else 0f)\n    Box(Modifier.background(Brush.linearGradient(cs, start = Offset(x, 0f))))\n}";
  const KT_STATIC = "fun Title(t: String) {\n    BasicText(t, style = TextStyle(brush = Brush.linearGradient(cs)))\n}\n\nfun Spin() {\n    val r by rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(900)))\n}";
  const KT_RING = "fun Ring() {\n    val r by rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(2600)))\n    drawCircle(Brush.sweepGradient(cs))\n}";
  const KT_SHADER = [
    "@Composable",
    "fun Sheen() {",
    "    val x by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1600)))",
    "    Box(Modifier.background(ShaderBrush(LinearGradientShader(Offset(x * size.width, 0f), Offset(x * size.width + 80f, 0f), cs))))",
    "}",
  ].join("\n");
  const KT_PAINT = [
    "fun Band(canvas: Canvas, x: Float) {",
    "    val t = rememberInfiniteTransition()",
    "    paint.shader = android.graphics.LinearGradient(x, 0f, x + 80f, 0f, a, b, Shader.TileMode.CLAMP)",
    "}",
  ].join("\n");
  const KT_COMPANION = "fun Glint() {\n    val x by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1600)))\n    drawRect(Brush.Companion.linearGradient(cs, start = Offset(x, 0f)))\n}";
  const KT_ANIMATE = [
    "@Composable",
    "fun Wipe() {",
    "    var x by remember { mutableFloatStateOf(0f) }",
    "    LaunchedEffect(Unit) { animate(0f, 1f, animationSpec = tween(1600)) { v, _ -> x = v } }",
    "    Box(Modifier.background(Brush.linearGradient(cs, start = Offset(x, 0f))))",
    "}",
  ].join("\n");
  const KT_TRANSITION = "@Composable\nfun Pass(on: Boolean) {\n    val o by updateTransition(on).animateOffset { if (it) Offset(1f, 0f) else Offset.Zero }\n    Box(Modifier.background(Brush.horizontalGradient(cs, startX = o.x)))\n}";
  const ROUND3: [string, Kind, boolean, string?][] = [
    ['<div style={{ background: "linear-gradient(90deg, transparent, white, transparent)", animation: "slide 1.6s infinite" }} />', "web", true],
    ["<style>{`.sk::after{background:linear-gradient(90deg,transparent,white,transparent);animation:s 1.6s infinite}`}</style>", "web", true],
    ['const band = {\n  backgroundImage: "linear-gradient(90deg, transparent, white, transparent)",\n  animation: "slide 1.6s infinite",\n};', "web", true],
    ['<motion.div\n  className="absolute inset-0 bg-gradient-to-r from-transparent via-white/60 to-transparent"\n  animate={{ x: ["-100%", "100%"] }}\n  transition={{ duration: 1.6, repeat: Infinity }}\n/>', "web", true],
    ['<linearGradient id="g"><animateTransform attributeName="gradientTransform" type="translate" from="-1 0" to="1 0" dur="1.6s" repeatCount="indefinite" /></linearGradient>', "web", true],
    ['<linearGradient id="g">\n  <animateTransform\n    attributeName="gradientTransform"\n    type="translate"\n    dur="1.6s"\n  />\n</linearGradient>', "web", true],
    ["@keyframes slide {\n  to { background-position-x: -200% }\n}", "css", true],
    ["@keyframes reveal {\n  to { mask-position-x: -100%; -webkit-mask-position-y: 0 }\n}", "css", true],
    [KT_SHADER, "kt", true],
    [KT_PAINT, "kt", true],
    [KT_COMPANION, "kt", true],
    [KT_ANIMATE, "kt", true],
    [KT_TRANSITION, "kt", true],
    ["Box(Modifier.placeholder(visible = true, highlight = PlaceholderHighlight.shimmer()))", "kt", true],
    [".aioa-glow-mine {\n  background: linear-gradient(90deg, transparent, white);\n  mix-blend-mode: screen;\n  animation: slide 1.6s infinite;\n}", "css", true, "client/web/src/zzblind/sub/index.css"],
    [".aioa-glow-mine {\n  mix-blend-mode: screen;\n}", "css", true, IDX],
    ['<span className="aioa-glow" data-look="ink" data-trigger="always">思考中</span>', "web", true],
  ];
  // [写法, 种类, 该不该报, 文件]; 反例是两轮盲审实跑漏报的写法 (#579), 正例是不该误报的
  const cases: [string, Kind, boolean, string?][] = [
    ['<span className="bg-gradient-to-r from-sky-500 to-pink-500 bg-clip-text text-transparent animate-[sweep_1.6s_linear_infinite]">思考中</span>', "web", true],
    ["@keyframes sweep {\n  to {\n    background-position: -200% 0;\n  }\n}", "css", true],
    ["@keyframes move { to { background-position: -200% 0 } }", "css", true],
    [".t {\n  background-clip: text;\n  animation: move 2s infinite;\n}", "css", true],
    ['const s = { WebkitBackgroundClip: "text", animation: "move 1s infinite" };', "web", true],
    [".x {\n  background-blend-mode: screen;\n}", "css", true],
    ['<div style={{ backgroundBlendMode: "lighten" }} />', "web", true],
    ['<div className="bg-blend-lighten" />', "web", true],
    ['<motion.span animate={{ backgroundPosition: ["0% 0", "200% 0"] }} />', "web", true],
    ['<WorkingIndicator label="思考中" />', "web", true],
    ['<span className="hx-shimmer-text">思考中</span>', "web", true],
    ['<div style={{ mixBlendMode: "lighten" }} />', "web", true],
    ['<span className="mix-blend-lighten" />', "web", true],
    [".logo {\n  mix-blend-mode: screen;\n}", "css", true],
    ["@keyframes my-shimmer {\n  to { opacity: 1 }\n}", "css", true],
    ['<Button variant="shimmer">升级</Button>', "web", true],
    ["drawRect(b, blendMode = BlendMode.Hardlight)", "kt", true],
    ["drawRect(b, blendMode = BlendMode.Softlight)", "kt", true],
    ["drawRect(b, blendMode = BlendMode.Difference)", "kt", true],
    ["drawRect(brush, blendMode = BlendMode.Lighten)", "kt", true],
    ["paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SCREEN)", "kt", true],
    [KT_SWEEP, "kt", true],
    ["val shader = RuntimeShader(SRC)", "kt", true],
    ["private fun ShimmerLabel(text: String) {", "kt", true],
    // 第二轮盲审的 11 种
    ["@media all { /* aioa-glow */ .evil { mix-blend-mode: screen } }", "css", true, IDX],
    [".evil,\n.not-aioa-glow {\n  mix-blend-mode: lighten;\n  background-blend-mode: screen;\n}", "css", true, IDX],
    [".skel::after {\n  background: linear-gradient(90deg, transparent, white, transparent);\n  animation: slide 1.6s infinite;\n}\n@keyframes slide {\n  to { transform: translateX(100%) }\n}", "css", true],
    ['<div ref={(e) => e?.animate([{ transform: "translateX(-100%)" }, { transform: "translateX(100%)" }], 1600)} className="bg-gradient-to-r from-transparent via-white/60 to-transparent" />', "web", true],
    [KT_SPARKLE, "kt", true],
    [KT_SKELETON, "kt", true],
    ["@keyframes reveal {\n  to { mask-position: -100% 0; -webkit-mask-position: -100% 0 }\n}", "css", true],
    ["@property --a { syntax: '<angle>'; inherits: false; initial-value: 0deg }\n@keyframes turn {\n  to { --a: 360deg }\n}", "css", true],
    ['ctx.globalCompositeOperation = "screen";', "web", true],
    ['<filter id="f"><feBlend mode="screen" in="SourceGraphic" /></filter>', "web", true],
    ['<stop offset="0"><animate attributeName="offset" values="0;1" dur="1.6s" repeatCount="indefinite" /></stop>', "web", true],
    ["import androidx.compose.ui.graphics.BlendMode as BM\nfun X() { drawRect(b, blendMode = BM.Screen) }", "kt", true],
    // 第三轮盲审的 8 种, 与绕开豁免的 3 种
    ...ROUND3,
    // 正例
    ['<span className="bg-gradient-to-r from-sky-500 to-pink-500 bg-clip-text text-transparent">静态渐变字</span>', "web", false],
    ["@keyframes spin {\n  to {\n    transform: rotate(360deg);\n  }\n}", "css", false],
    ['<div style={{ backgroundPosition: "center" }} className="animate-spin" />', "web", false],
    ['<div className="bg-gradient-to-b from-card to-transparent" />\n<Loader className="animate-spin" />', "web", false],
    [".card {\n  background: linear-gradient(var(--a), var(--b));\n}\n.spin {\n  animation: spin 1s linear infinite;\n}", "css", false],
    [".aioa-glow-band {\n  mix-blend-mode: lighten;\n}", "css", false, IDX],
    [".aioa-glow-band:is(.dark *) {\n  mix-blend-mode: darken;\n}", "css", false, IDX],
    ["@media (hover: hover) {\n  .aioa-glow[data-trigger=\"hover\"]:hover > .aioa-glow-clip > .aioa-glow-band {\n    animation: aioa-glow-sweep 2200ms infinite;\n  }\n}", "css", false, IDX],
    ["@keyframes aioa-glow-sweep {\n  to {\n    background-position: 0 0;\n  }\n}", "css", false, IDX],
    [".aioa-glow-band {\n  mix-blend-mode: lighten;\n}", "css", true, "client/web/src/other.css"],
    ['<KitGlow trigger="always">{label}</KitGlow>', "web", false],
    ["drawRect(c, blendMode = BlendMode.SrcOver)\ndrawRect(m, blendMode = BlendMode.DstIn)", "kt", false],
    ["paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)", "kt", false],
    [KT_STATIC, "kt", false],
    [KT_RING, "kt", false],
    ["HxButtonVariant.Shimmer -> ButtonLook(c.accent, c.onAccent, null)", "kt", false],
    ["Row(Modifier.kitGlow(KitGlowTrigger.Once, n)) {", "kt", false],
    ['const ring = {\n  background: "conic-gradient(from 0deg, var(--a), transparent)",\n  animation: "spin 2.6s linear infinite",\n};', "web", false],
    ['<div className="bg-gradient-to-b from-card to-transparent" />\n<Loader className="animate-spin" style={{ transition: "opacity 200ms" }} />', "web", false],
  ];
  for (const [text, kind, bad, file] of cases) if (Boolean(hits(text, kind, file).length) !== bad) throw new Error(`自测: ${bad ? "该报的没报" : "不该报的报了"}: ${text}`);
  console.log(`流光着色守卫自测通过: ${cases.filter((c) => c[2]).length} 条反例都抓到, ${cases.filter((c) => !c[2]).length} 条正例不误报`);
}

const errs: string[] = [];
const scan = (scope: { roots: string[]; skip: RegExp[] }, ext: RegExp) => {
  for (const root of scope.roots)
    for (const f of walk(root, ext, scope.skip)) {
      const kind: Kind = f.endsWith(".css") ? "css" : f.endsWith(".kt") ? "kt" : "web";
      errs.push(...hits(readFileSync(f, "utf8"), kind, f).map((x) => `${f}:${x}`));
    }
};
scan(WEB, /\.(tsx?|css)$/);
scan(ANDROID, /\.kt$/);
if (errs.length) {
  console.error(`流光着色核对失败 (${errs.length} 处, 见 docs/design/ui-spec/patterns/glow.md):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log("流光着色核对通过: 混合着色与扫光只在 KitGlow, 没有存量例外");
