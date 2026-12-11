import type { Kind } from "./check-glow-css";

// 流光着色守卫自测 (#577 #579): [写法, 种类, 该不该报, 文件]; 反例是各轮盲审实跑漏报的写法, 正例是不该误报的正常写法
type Case = [string, Kind, boolean, string?];
const IDX = "client/web/src/index.css";
const kt = (...l: string[]) => l.join("\n");

const KT_SWEEP = kt("@Composable", "private fun GlowLabel(text: String, a: Color, b: Color) {", "    val x by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1000)))", "    BasicText(text, style = TextStyle(brush = Brush.horizontalGradient(listOf(a, b), startX = x)))", "}");
const KT_SPARKLE = kt("fun Modifier.sparkle(): Modifier = composed {", "    val x by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1600)))", "    drawWithContent {", "        drawContent()", "        drawRect(Brush.linearGradient(cs, start = Offset(x * size.width, 0f), end = Offset(x * size.width + 80f, 0f)), blendMode = BlendMode.SrcAtop)", "    }", "}");
const KT_SKELETON = kt("@Composable", "fun Skeleton() {", "    val x by animateFloatAsState(if (on) 1f else 0f)", "    Box(Modifier.background(Brush.linearGradient(cs, start = Offset(x, 0f))))", "}");
const KT_SHADER = kt("@Composable", "fun Sheen() {", "    val x by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1600)))", "    Box(Modifier.background(ShaderBrush(LinearGradientShader(Offset(x * size.width, 0f), Offset(x * size.width + 80f, 0f), cs))))", "}");
const KT_PAINT = kt("fun Band(canvas: Canvas, x: Float) {", "    val t = rememberInfiniteTransition()", "    paint.shader = android.graphics.LinearGradient(x, 0f, x + 80f, 0f, a, b, Shader.TileMode.CLAMP)", "}");
const KT_COMPANION = kt("fun Glint() {", "    val x by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1600)))", "    drawRect(Brush.Companion.linearGradient(cs, start = Offset(x, 0f)))", "}");
const KT_ANIMATE = kt("@Composable", "fun Wipe() {", "    var x by remember { mutableFloatStateOf(0f) }", "    LaunchedEffect(Unit) { animate(0f, 1f, animationSpec = tween(1600)) { v, _ -> x = v } }", "    Box(Modifier.background(Brush.linearGradient(cs, start = Offset(x, 0f))))", "}");
const KT_TRANSITION = kt("@Composable", "fun Pass(on: Boolean) {", "    val o by updateTransition(on).animateOffset { if (it) Offset(1f, 0f) else Offset.Zero }", "    Box(Modifier.background(Brush.horizontalGradient(cs, startX = o.x)))", "}");
const KT_BARE = kt("import androidx.compose.ui.graphics.Brush.Companion.linearGradient", "", "fun Glint() {", "    val x by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1600)))", "    drawRect(linearGradient(cs, start = Offset(x, 0f)))", "}");
const KT_BARE_ONCE = kt("import androidx.compose.ui.graphics.Brush.Companion.horizontalGradient as hg", "", "fun Wipe() {", "    val a = remember { Animatable(0f) }", "    val sx = a.value * width", "    drawRect(hg(cs, startX = sx))", "}");
const KT_STATIC = kt("fun Title(t: String) {", "    BasicText(t, style = TextStyle(brush = Brush.linearGradient(cs)))", "}", "", "fun Spin() {", "    val r by rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(900)))", "}");
const KT_RING = kt("fun Ring() {", "    val r by rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(2600)))", "    drawCircle(Brush.sweepGradient(cs))", "}");
const KT_ROWS = kt("@Composable", "fun Rows(items: List<Item>) {", "    LazyColumn { items(items) { Row(Modifier.animateItem()) { Text(it.name) } } }", "    Box(Modifier.fillMaxWidth().height(24.dp).background(Brush.verticalGradient(listOf(Color.Transparent, bg))))", "}");
const KT_AREA = kt("@Composable", "fun Area(points: List<Float>) {", "    val p by animateFloatAsState(1f, tween(600))", "    Canvas(Modifier.fillMaxSize()) {", "        val path = areaPath(points, size, p)", "        drawPath(path, Brush.verticalGradient(listOf(fill, Color.Transparent)))", "    }", "}");
const KT_CARD = kt("@Composable", "fun Card() {", "    Column(Modifier.animateContentSize().background(Brush.linearGradient(listOf(a, b)))) { Text(t) }", "}");

const BEFORE: Case[] = [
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
];
const ROUND2: Case[] = [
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
];
const ROUND3: Case[] = [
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
// 第四轮盲审次要 1 的 5 种, 与一次性动画同元素的变体
const ROUND4: Case[] = [
  ['const band = cn(\n  "absolute inset-0 bg-gradient-to-r from-transparent via-white/60 to-transparent",\n  "animate-[slide_1.6s_ease-in-out_infinite]",\n);', "web", true],
  [".sk-band {\n  background: linear-gradient(90deg, transparent, white, transparent);\n}\n.sk:hover > .sk-band {\n  animation: sk-move 1.6s ease-in-out infinite;\n}\n@keyframes sk-move {\n  to { transform: translateX(100%) }\n}", "css", true],
  [KT_BARE, "kt", true],
  ["<style>{`.sk{background:linear-gradient(90deg,#0000,#fff,#0000);animation-name:sk;animation-duration:1.6s}`}</style>", "web", true],
  ["@-webkit-keyframes slide {\n  to { background-position: -200% 0 }\n}", "css", true],
  [KT_BARE_ONCE, "kt", true],
  ['<motion.div className="bg-gradient-to-r from-transparent via-white/60 to-transparent" animate={{ x: "100%" }} />', "web", true],
  ['<div className="bg-gradient-to-r from-transparent via-white to-transparent animate-[sweep_1.6s_ease-in-out]" />', "web", true],
  ['<svg><defs><linearGradient id="b"><stop offset="0" /></linearGradient></defs><rect fill="url(#b)" width="40" height="8"><animateTransform attributeName="transform" type="translate" from="-40 0" to="200 0" dur="1.6s" /></rect></svg>', "web", true],
];
// 第四轮盲审的 8 种正常写法, 都不该报
const NORMAL: Case[] = [
  ['export function Rows() {\n  return (\n    <>\n      <m.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>\n        {rows}\n      </m.div>\n      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-background to-transparent" />\n    </>\n  );\n}', "web", false],
  ['<Sparkline animate={false} data={d} />\n<div style={{ maskImage: "linear-gradient(to bottom, black, transparent)" }} />', "web", false],
  ['<Sparkline animate={false} style={{ maskImage: "linear-gradient(to bottom, black, transparent)" }} />', "web", false],
  ['type Props = { animation: "fade" | "none" };\nconst HEAD = "bg-gradient-to-r from-primary/20 to-transparent";', "web", false],
  ['function Head() {\n  const ref = useRef<HTMLDivElement>(null);\n  useEffect(() => {\n    ref.current?.animate([{ opacity: 0 }, { opacity: 1 }], 150);\n  }, []);\n  return <header ref={ref}><div className="bg-gradient-to-r from-card to-muted" /></header>;\n}', "web", false],
  [".toast {\n  background: linear-gradient(var(--a), var(--b));\n  animation: toast-in 200ms ease-out;\n}\n@keyframes toast-in {\n  from { opacity: 0 }\n  to { opacity: 1 }\n}", "css", false],
  [".title {\n  background: linear-gradient(90deg, var(--a), var(--b));\n  background-clip: text;\n  color: transparent;\n}\n.spinner {\n  animation: spin 1s linear infinite;\n}\n@keyframes spin {\n  to { transform: rotate(360deg) }\n}", "css", false],
  ['<div className="h-4 rounded bg-gradient-to-r from-muted to-muted/60 animate-pulse" />', "web", false],
  ['<svg>\n  <polyline points={pts} />\n  <circle cx={x} cy={y} r="3">\n    <animate attributeName="r" values="3;5;3" dur="1.6s" repeatCount="indefinite" />\n  </circle>\n</svg>', "web", false],
  ['<svg>\n  <linearGradient id="area"><stop offset="0" stopColor="currentColor" /></linearGradient>\n  <path d={area} fill="url(#area)" />\n  <circle cx={x} cy={y} r="3">\n    <animate attributeName="r" values="3;5;3" dur="1.6s" repeatCount="indefinite" />\n  </circle>\n</svg>', "web", false],
  [KT_ROWS, "kt", false],
  [KT_AREA, "kt", false],
  [KT_CARD, "kt", false],
];
const OK: Case[] = [
  ['<span className="bg-gradient-to-r from-sky-500 to-pink-500 bg-clip-text text-transparent">静态渐变字</span>', "web", false],
  ["@keyframes spin {\n  to {\n    transform: rotate(360deg);\n  }\n}", "css", false],
  ['<div style={{ backgroundPosition: "center" }} className="animate-spin" />', "web", false],
  ['<div className="bg-gradient-to-b from-card to-transparent" />\n<Loader className="animate-spin" />', "web", false],
  [".card {\n  background: linear-gradient(var(--a), var(--b));\n}\n.spin {\n  animation: spin 1s linear infinite;\n}", "css", false],
  [".aioa-glow-band {\n  mix-blend-mode: lighten;\n}", "css", false, IDX],
  [".aioa-glow-band:is(.dark *) {\n  mix-blend-mode: darken;\n}", "css", false, IDX],
  ['@media (hover: hover) {\n  .aioa-glow[data-trigger="hover"]:hover > .aioa-glow-clip > .aioa-glow-band {\n    animation: aioa-glow-sweep 2200ms infinite;\n  }\n}', "css", false, IDX],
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

export const CASES: Case[] = [...BEFORE, ...ROUND2, ...ROUND3, ...ROUND4, ...NORMAL, ...OK];
