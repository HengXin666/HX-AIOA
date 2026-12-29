import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hxUiKtSrc } from "./hx-ui-kt-src.mjs";
import { CLIENT_CAPS, CLIENT_KINDS, CUSTOM_GLYPHS, FN_ICON, KIT_NAMES, kitBuiltOn, NATIVE_FROZEN, UI_ICONS, UI_KIT } from "@hx-aioa/protocol";

// AIOA Kit 两端核对 (#214): 目录里每个件两端都有, 插件图标两端都内置, 手写插件界面不新增, 页面里的原生控件只减不增 (棘轮)。
// pnpm run check:kit; --update-debt 在原生控件减少后刷新 design/ui-debt.json (只能变少)。
const WEB_KIT = "client/web/src/ui/kit/index.ts";
// 通用件在钉住版本的 HX-UI-KT (tools/hx-ui-kt-src.mjs 取源码), 业务件在 :ui; 两处一起看 (#1107)
const ANDROID_KIT = hxUiKtSrc();
const ANDROID_BIZ = "client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit";
const ANDROID_ICONS = `${ANDROID_KIT}/LucideIcons.kt`;
const WEB_SRC = "client/web/src/ui";
const WEB_TOPIC = "client/web/src/ui/chat/topic";
const LUCIDE_WEB = "client/web/node_modules/lucide-react/dist/esm/icons";
const ANDROID_SRC = "client/android/app/src";
const DEBT = "design/ui-debt.json";
// 原生控件与写死颜色: kit 目录本身, 终端 (xterm 自绘), dev 截图入口与自测不算
const RAW = /<(button|input|select|textarea)\b|#[0-9a-fA-F]{6}\b|#(?=[0-9a-fA-F]{0,2}[a-fA-F])[0-9a-fA-F]{3}\b|\b(rgba?|hsla?)\(|\b(bg|text|border)-(zinc|slate|neutral|gray|stone)-\d/g;
const SKIP = [/\/kit\//, /\/com\/hengxin\/hxui\//, /\/term\//, /dev-harness/, /\/ui\/dev\//, /\.harness\.tsx$/, /\.check\.tsx?$/];
// 安卓页面: 写死颜色, 字号与手拼圆角容器 (组件库 kit 包本身不算)
const ANDROID_PAGES = "client/android/app/src/main/java/com/hengxin/aioa/ui";
const RAW_KT = /Color\(0x|fontSize\s*=\s*\d+(\.\d+)?\.sp|RoundedCornerShape\(\d/g;
// 琉璃材质单一来源 (#281): 页面与画廊不自己拼玻璃 / 半透明面 / material3 容器 / 写死颜色; Kit 里的模糊与 acrylic 只在材质文件
const ANDROID_GLASS_SCOPES = ["client/android/app/src/main/java", "client/android/gallery/src"];
const GLASS_RULES: [RegExp, string][] = [
  [/import dev\.chrisbanes\.haze|\bhaze(Source|Effect|Child|Blur|Glass)\b/, "直接用 Haze, 改用 Kit 玻璃件或 Modifier.liuli (取样源类型用 GlassBackdrop)"],
  [/\.background\([^\n]*\.copy\(\s*(alpha\s*=|[\d.]+f?\s*\))/, "background 里写死透明度, 改用 Kit 件或 Modifier.liuli / liuliWash 的档位"],
  [/import androidx\.compose\.material3\.(\*|Surface|Card|ElevatedCard|OutlinedCard|AlertDialog|BasicAlertDialog|DatePickerDialog|ModalBottomSheet|DropdownMenu|DropdownMenuItem)\b/, "material3 容器, 改用 Kit 的 Card / ConfirmDialog / Sheet / QuickMenu"],
  [/Color\(0x/, "写死颜色, 改用 Aioa.colors 令牌"],
];
const KIT_MATERIAL = ["Liuli.kt", "Glass.kt", "Wallpaper.kt", "WindowGlass.kt", "LiuliInline.kt"];
const KIT_ACRYLIC = ["Liuli.kt", "LiuliChat.kt", "LiuliInline.kt"];
const KIT_GLASS_RULES: [RegExp, string, string[]][] = [
  [/\bhaze(Source|Effect|Child|Blur|Glass)\b|HazeBlurStyle|HazeColorEffect|GlassStyle/, "Kit 里的模糊只在材质文件 (Liuli.kt 等), 别的件用 Modifier.liuli", KIT_MATERIAL],
  [/\.acrylic\.copy\((?!\s*alpha\s*=\s*(Liuli\.|weight\.))/, "acrylic 透明度只在 Liuli.kt (LiuliWeight / Liuli 常量)", KIT_ACRYLIC],
];
// 服务端插件代码 (官方, 不含挂载的私有源): 写了 views 的要有 expectView 单测
const SERVER_SRC = "server/src";
const SERVER_TEST = "server/test";
// 能力表里的组件类型冻结 (#214): 插件专属的 (todo, cloud_agent) 不再新增, 新界面走 plugin_view
const KNOWN_ITEMS = ["value", "sparkline", "line", "ring", "status_grid", "task_card", "list", "report", "button", "chat", "approval", "todo", "cloud_agent", "plugin_view"];

const errs: string[] = [];
const read = (p: string) => readFileSync(p, "utf8");

const web = read(WEB_KIT);
// planned: 已定契约还没实现的件 (#535), 不核对两端; todo: 只核对已做的那一端 (#2351)
const builtOn = (end: "web" | "android") => KIT_NAMES.filter((n) => { const k = UI_KIT.find((x) => x.name === n); return !k || kitBuiltOn(k, end); });
const built = builtOn("web").filter((n) => builtOn("android").includes(n));
for (const n of builtOn("web")) if (!new RegExp(`\\b${n}\\b`).test(web)) errs.push(`Web ${WEB_KIT} 没有导出 ${n}`);

if (existsSync(ANDROID_KIT)) {
  const kt = [ANDROID_KIT, ANDROID_BIZ].filter((d) => existsSync(d)).flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".kt")).map((f) => read(join(d, f)))).join("\n");
  for (const n of builtOn("android")) if (!new RegExp(`fun (<[^>]+> )?${n}\\(`).test(kt)) errs.push(`安卓 kit 包里没有 @Composable fun ${n}(...)`);
  const icons = read(ANDROID_ICONS);
  for (const i of UI_ICONS) if (!icons.includes(`"${i}" to`)) errs.push(`安卓 LucideIcons.kt 缺图标 ${i} (tools/gen_icons.py 加上再生成)`);
  for (const [name, paths] of Object.entries(CUSTOM_GLYPHS))
    if (!icons.includes(`"${name}" to listOf(${paths.map((d) => `"${d}"`).join(", ")})`)) errs.push(`安卓 LucideIcons.kt 的 ${name} 与协议 CUSTOM_GLYPHS 不一致 (#569 #846)`);
  for (const i of Object.values(FN_ICON)) if (!icons.includes(`"${i}" to`)) errs.push(`安卓 LucideIcons.kt 缺功能图标 ${i} (#846, tools/gen_icons.py 加上)`);
}

// 功能图标 (#846): 一个功能一个图标, Web 要么是自绘 (CUSTOM_GLYPHS) 要么 lucide-react 有; 议题文件不许借群的图标
const fnSeen = new Map<string, string>();
for (const [fn, icon] of Object.entries(FN_ICON)) {
  if (fnSeen.has(icon)) errs.push(`FN_ICON 里 ${fnSeen.get(icon)} 与 ${fn} 是同一个图标 ${icon}: 一个功能一个图标 (#846)`);
  fnSeen.set(icon, fn);
  if (existsSync(LUCIDE_WEB) && !(icon in CUSTOM_GLYPHS) && !existsSync(join(LUCIDE_WEB, `${icon}.mjs`))) errs.push(`FN_ICON.${fn} = ${icon}: lucide-react 没有这个图标, 自绘的登记进 CUSTOM_GLYPHS (#846)`);
}
for (const f of [...walk(WEB_TOPIC, /\.tsx?$/), ...walk(ANDROID_SRC, /^(Topic|GroupTopics).*\.kt$/, [], [/\/build\//])])
  if (/\bMessagesSquare\b|"messages-square"/.test(read(f))) errs.push(`${f}: 议题不用群的图标 messages-square, 用 kit 的 TopicIcon / "topic" (#846)`);

for (const k of CLIENT_KINDS) for (const id of Object.keys(CLIENT_CAPS[k].native)) if (!NATIVE_FROZEN[k].includes(id)) errs.push(`能力表 ${k}.native 新增了手写插件界面 ${id}: 插件界面走 views + 插槽 (#214)`);

for (const k of CLIENT_KINDS) for (const t of Object.keys(CLIENT_CAPS[k].items)) if (!KNOWN_ITEMS.includes(t)) errs.push(`能力表 ${k}.items 新增了组件类型 ${t}: 插件界面走 plugin_view (#214)`);

function walk(dir: string, ext: RegExp, out: string[] = [], skip = SKIP): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, ext, out, skip);
    else if (ext.test(f) && !skip.some((re) => re.test(p))) out.push(p);
  }
  return out;
}

const viewPlugins = walk(SERVER_SRC, /\.ts$/).filter((f) => !f.includes("/private/") && /defineServerPlugin\(/.test(read(f)) && /\bviews:\s*\{/.test(read(f)));
const tested = walk(SERVER_TEST, /\.test\.ts$/).some((f) => /^[^/]*\bexpectView\(/m.test(read(f)));
if (viewPlugins.length && !tested) errs.push(`服务端插件 ${viewPlugins.join(", ")} 写了 views, server/test 里要用 expectView 校验界面`);

const glassHits = (file: string, rules: [RegExp, string][]) =>
  read(file).split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    for (const [re, why] of rules) if (re.test(line)) errs.push(`${file}:${i + 1}: ${why}`);
  });
for (const dir of ANDROID_GLASS_SCOPES) for (const f of walk(dir, /\.kt$/, [], [/\/build\//])) glassHits(f, GLASS_RULES);
for (const f of [...walk(ANDROID_KIT, /\.kt$/, [], []), ...walk(ANDROID_BIZ, /\.kt$/, [], [])]) {
  const name = f.slice(f.lastIndexOf("/") + 1);
  glassHits(f, KIT_GLASS_RULES.filter(([, , allow]) => !allow.includes(name)).map(([re, why]) => [re, why] as [RegExp, string]));
}

// 选择器只有一套 (#535, docs/design/ui-spec/patterns/picker.md): 分段 KitSegment, 筛选标签 KitChips, 找人 KitPeoplePicker。
// 页面里直接用 HX-UI ToggleGroup / ChipGroup, 一排按 "选中换颜色" 的按钮, 安卓 forEach 拼 Chip 都算第二套; 存量已清空 (#535), 新文件不收
const PICKER_RULES: [RegExp, string][] = [
  [/from "@hx\/ui\/ui\/(toggle-group|chip-group)"/, "直接用 HX-UI ToggleGroup / ChipGroup, 改用 KitSegment / KitChips"],
  [/<Button\b(?![^>]*\basChild\b)[^>]*\bkey=\{[^>]*variant=\{[^}]*\?\s*"secondary"\s*:\s*"(ghost|outline)"/, "一排按钮换颜色当选择器, 改用 KitSegment / KitChips"],
  [/forEach \{[^}]*\bChip\(/, "forEach 拼 Chip 当选择器, 改用 KitSegment / KitChips"],
];
const PICKER_LEGACY = new Set<string>([]);
for (const f of [...walk(WEB_SRC, /\.tsx?$/), ...walk(ANDROID_PAGES, /\.kt$/)]) {
  if (PICKER_LEGACY.has(f)) continue;
  read(f).split("\n").forEach((line, i) => {
    for (const [re, why] of PICKER_RULES) if (re.test(line)) errs.push(`${f}:${i + 1}: ${why} (#535)`);
  });
}

const now: Record<string, number> = {};
const scan = (files: string[], re: RegExp) => {
  for (const f of files) {
    const n = (read(f).match(re) ?? []).length;
    if (n) now[f] = n;
  }
};
scan(walk(WEB_SRC, /\.tsx?$/), RAW);
scan(walk(ANDROID_PAGES, /\.kt$/), RAW_KT);
const debt = existsSync(DEBT) ? (JSON.parse(read(DEBT)) as Record<string, number>) : {};
for (const [f, n] of Object.entries(now)) if (n > (debt[f] ?? 0)) errs.push(`${f}: 原生控件或写死颜色 ${n} 处, 超过存量 ${debt[f] ?? 0}; 用 HX-UI 与 AIOA Kit`);
// 刷新存量只会变少: 已记的文件取较小值, 没记的文件 (新代码) 不收; 只有存量文件还不存在时整份建立
if (process.argv.includes("--update-debt")) {
  const first = !existsSync(DEBT);
  const next = Object.fromEntries(
    Object.entries(now)
      .filter(([f]) => first || f in debt)
      .map(([f, n]) => [f, first ? n : Math.min(n, debt[f]!)] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(DEBT, `${JSON.stringify(next, null, 2)}\n`);
}

if (errs.length) {
  console.error(`AIOA Kit 核对失败 (${errs.length} 处):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
const total = Object.values(now).reduce((a, b) => a + b, 0);
console.log(`AIOA Kit 核对通过: ${built.length} 个件两端齐全 (另有 ${KIT_NAMES.length - built.length} 个已定契约待实现或只做了一端), ${UI_ICONS.length} 个图标, 两端存量原生控件与写死样式 ${total} 处 (只减不增)`);
