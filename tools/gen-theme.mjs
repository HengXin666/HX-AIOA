#!/usr/bin/env node
// 由 design/theme.json 与锁定的 HX-UI 生成两端主题令牌 (#230), 两端同一个 HX-UI 版本 (#498)。
//   node tools/gen-theme.mjs              生成
//   node tools/gen-theme.mjs --check      核对: 锁定版本与 Web 依赖一致, theme.json 只指向存在的 HX-UI 变量, 生成物最新, 端内没有手写的主题覆盖
//   node tools/gen-theme.mjs --self-test  守卫自测: 每种违规都要报出来
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareErrors, compareRadius, compareRows, radiusErrors } from "./theme/compare.mjs";
import { themeDoc } from "./theme/doc.mjs";
import { ktHxVersion, ktLagErrors, lockErrors, tokensKt, variantsKt } from "./theme/hx-ui-kt.mjs";
import { hxUiDist, hxUiKtSrc, hxUiKtVersion } from "./hx-ui-kt-src.mjs";
import { SEED_FIXTURE, SEED_KT, SEED_TS, deriveFixture, seedErrors, seedInputVars, seedKt, seedTs } from "./theme/seed.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// HX-UI 生成物与通用令牌在 HX-UI-KT (独立仓 HengXin666/HX-UI-KT, 包 com.hengxin.hxui, #1107), 默认皮肤只取 HX-UI;
// 本仓只读钉住版本的库源码 (tools/hx-ui-kt-src.mjs) 核对它与 design/theme.json 一致, 不往库里写, 库里的要改去 HX-UI-KT 发版;
// AIOA 自己的主题 (android.light / dark, 主题插件旧名, :link 用的色值) 生成到 :ui, 经 HxTheme 的 overrides 注入
const KIT = hxUiKtSrc();
const BIZ = "client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit";
const P = {
  theme: "design/theme.json",
  hxTokens: "client/web/node_modules/@hx/ui/dist/tokens.json",
  hxComponents: "client/web/node_modules/@hx/ui/dist/components.json",
  lock: "design/hx-ui.lock.json",
  webPkg: "client/web/package.json",
  css: "client/web/src/theme.gen.css",
  webTs: "client/web/src/core/theme.gen.ts",
  kitTs: "client/web/src/ui/kit/tone.gen.ts",
  webKit: "client/web/src/ui/kit/",
  protoTs: "protocol/src/v1/theme.gen.ts",
  seedTs: SEED_TS,
  seedFixture: SEED_FIXTURE,
  seedKt: SEED_KT,
  kt: `${KIT}/ThemeTokens.kt`,
  aioaKt: `${BIZ}/AioaThemeTokens.kt`,
  hxKt: `${KIT}/HxUiTokens.kt`,
  hxVariantsKt: `${KIT}/HxVariants.kt`,
  tokensKt: `${KIT}/Tokens.kt`,
  liuliKt: `${KIT}/Liuli.kt`,
  chartKt: `${KIT}/ChartPalette.kt`,
  controlsKt: `${KIT}/Controls.kt`,
  webSrc: "client/web/src",
  doc: "docs/api/theme.md",
};
const HEADER = "由 tools/gen-theme.mjs 从 design/theme.json 生成, 请勿手改";
const HEX = /^#[0-9A-Fa-f]{6}$/;
const AIOA_VAR = /^--aioa-/;
// 只该出现在生成物里的默认主题, 色板与 tone 表
const KT_OWNED = ["Graphite", "MatColor", "LiuliColor", "Minimal", "KitTone", "ThemeDarkArgb"];
const KT_GENERATED = () => [P.kt, P.aioaKt, P.seedKt];
// 组合默认主题的文件: 色值只从生成物取, 不写死, 不直接取 HX-UI 变量
const KT_GUARDED = [P.tokensKt, P.liuliKt, P.chartKt, P.controlsKt];

const read = (p) => readFileSync(join(ROOT, p), "utf8");
// Web 覆盖的值可写 android.palette 的色板名 (Graphite.g2), 两端同一份色值 (#780)
const PAL_REF = /^([A-Z]\w*)\.(\w+)$/;
export const palValue = (theme, v) => {
  const m = PAL_REF.exec(v);
  return m && !m[2].startsWith("$") ? (theme.android.palette[m[1]]?.[m[2]] ?? v) : v;
};
const entries = (o) => Object.entries(o).filter(([k]) => !k.startsWith("$"));
const camel = (s) => s.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
const pascal = (s) => s.replace(/^./, (c) => c.toUpperCase());
const kebab = (t) => t.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`);
// 语义令牌在 Web 的名字: CSS 变量 --sem-*, Tailwind 颜色 sem-* (text-sem-text-muted, bg-sem-card)
const sem = (t) => `sem-${kebab(t)}`;
const ktColor = (hex) => `Color(0xFF${hex.slice(1).toUpperCase()})`;
const hxNames = (t) => new Set([t.colors, ...Object.values(t.skins)].filter(Boolean).flatMap((s) => [...Object.keys(s.light ?? {}), ...Object.keys(s.dark ?? {})]));
const colorFields = (tokensKt) => new Set([...(tokensKt.match(/data class AioaColors\(([\s\S]*?)\n\)/)?.[1] ?? "").matchAll(/val (\w+): Color/g)].map((m) => m[1]));

function sameKeys(where, got, want, errs) {
  const g = got.join(","), w = want.join(",");
  if (g !== w) errs.push(`${where} 的令牌与 tokens 不一致: ${g} != ${w}`);
}

/** theme.json 自身: 语义名两端齐全, 只指向存在的 HX-UI 变量与 AioaColors 字段。 */
export function validate(theme, ctx) {
  const errs = [];
  const tokens = entries(theme.tokens).map(([k]) => k);
  const isToken = (t) => tokens.includes(t);
  for (const [old, sem] of entries(theme.legacy)) for (const t of sem) if (!isToken(t)) errs.push(`legacy.${old} 指向不存在的语义令牌 ${t}`);
  for (const t of theme.locked.tokens) if (!isToken(t)) errs.push(`locked 里的 ${t} 不是语义令牌`);
  for (const [t, m] of entries(theme.compare.reasons)) {
    if (t === "radius") continue; // 默认圆角 (#533) 不是颜色, 由 radiusErrors 核
    if (!isToken(t)) errs.push(`compare.reasons.${t} 不是语义令牌`);
    for (const k of Object.keys(m)) if (!["light", "dark"].includes(k)) errs.push(`compare.reasons.${t}.${k}: 只能写 light / dark`);
  }
  sameKeys("web.vars", entries(theme.web.vars).map(([k]) => k), tokens, errs);
  const webVar = (where, v) => {
    if (!AIOA_VAR.test(v) && !ctx.webVars.has(v.replace(/^--/, ""))) errs.push(`${where}: ${v} 不是 HX-UI 的变量`);
  };
  for (const [t, vars] of entries(theme.web.vars)) for (const v of vars) if (AIOA_VAR.test(v)) errs.push(`web.vars.${t}: ${v} 不是 HX-UI 的变量`); else webVar(`web.vars.${t}`, v);
  for (const [v] of entries(theme.web.root)) if (!AIOA_VAR.test(v)) errs.push(`web.root: ${v} 只能写 --aioa-* 变量`);
  for (const [sel, vars] of entries(theme.web.scopes)) for (const [v] of entries(vars)) webVar(`web.scopes.${sel}`, v);
  for (const [skin, modes] of Object.entries(theme.web.skins)) {
    if (!ctx.webSkins.has(skin)) errs.push(`web.skins.${skin}: HX-UI 没有这个皮肤`);
    for (const [mode, vars] of Object.entries(modes)) {
      for (const [v, val] of entries(vars)) {
        webVar(`web.skins.${skin}.${mode}`, v);
        if (PAL_REF.test(val) && palValue(theme, val) === val) errs.push(`web.skins.${skin}.${mode}.${v}: ${val} 不在 android.palette 里`);
      }
    }
  }
  if (!ctx.webSkins.has(theme.web.accentPreset)) errs.push(`web.accentPreset: HX-UI 没有 ${theme.web.accentPreset} 这个强调色预设`);
  const tones = theme.tones;
  for (const [tone, t] of entries(tones.palette)) if (!isToken(t)) errs.push(`tones.palette.${tone} 指向不存在的语义令牌 ${t}`);
  for (const tone of tones.series.order) if (!tones.palette[tone]) errs.push(`tones.series 里的 ${tone} 不在 tones.palette`);
  for (const [k, v] of entries(tones.kit)) {
    if (v.text !== null && !isToken(v.text)) errs.push(`tones.kit.${k}.text 指向不存在的语义令牌 ${v.text}`);
    if (!tones.palette[v.dot]) errs.push(`tones.kit.${k}.dot 的 ${v.dot} 不在 tones.palette`);
  }
  const ap = theme.appearance;
  for (const c of ap.accents) if (!HEX.test(c)) errs.push(`appearance.accents: ${c} 不是 #RRGGBB`);
  sameKeys("android.fields", entries(theme.android.fields).map(([k]) => k), tokens, errs);
  for (const [t, f] of entries(theme.android.fields)) if (!ctx.aioaFields.has(f)) errs.push(`android.fields.${t}: AioaColors 没有字段 ${f}`);
  for (const [group, colors] of Object.entries(theme.android.palette)) for (const [k, v] of entries(colors)) if (!HEX.test(v)) errs.push(`android.palette.${group}.${k}: ${v} 不是 #RRGGBB`);
  for (const mode of ["light", "dark"]) {
    for (const [f, v] of entries(theme.android[mode])) {
      const where = `android.${mode}.${f}`;
      if (!ctx.aioaFields.has(f)) errs.push(`${where}: AioaColors 没有这个字段`);
      if (v.startsWith("hx.")) {
        if (!ctx.androidHx.has(v.slice(3))) errs.push(`${where}: ${v} 不是 HX-UI 的变量`);
      } else if (!HEX.test(v)) {
        const [group, key] = v.split(".");
        if (!theme.android.palette[group]?.[key] || key.startsWith("$")) errs.push(`${where}: ${v} 不在 android.palette 里`);
      }
    }
  }
  errs.push(...seedErrors(theme, ctx.hx.tokens, ctx.webVars));
  return errs;
}

/** 多个对象按序取色的语义令牌 (tones.series.order 经 tones.palette 落到令牌), 三端同一张表。 */
const seriesTokens = (theme) => theme.tones.series.order.map((tone) => theme.tones.palette[tone]);

function ktValue(mode, v) {
  if (v.startsWith("hx.")) return `HxUi.${mode}.${camel(v.slice(3))}`;
  return HEX.test(v) ? ktColor(v) : v;
}

// 默认深色主题里能落到色值的语义令牌 (十六进制或色板引用), 给不能用 Compose 的地方 (#859 通知头像)
function darkArgb(theme) {
  const hexOf = (v) => (HEX.test(v) ? v : theme.android.palette[v.split(".")[0]]?.[v.split(".")[1]]);
  return entries(theme.android.fields)
    .map(([t, f]) => [t, hexOf(theme.android.dark[f] ?? "")])
    .filter(([, h]) => typeof h === "string" && HEX.test(h))
    .map(([t, h]) => `    const val ${kebab(t).toUpperCase().replaceAll("-", "_")} = 0xFF${h.slice(1).toUpperCase()}.toInt()`);
}

// HX-UI 的皮肤落到 AioaColors: 每个语义令牌取 web.vars 的第一个 HX-UI 变量, 与 Web 同一份映射
function hxSkinRows(theme, mode) {
  return entries(theme.android.fields).map(([t, f]) => `        ${f} = HxUi.${mode}.${camel(theme.web.vars[t][0].slice(2))},`);
}

function kotlin(theme) {
  const fields = entries(theme.android.fields);
  const enumRows = fields.map(([t, f]) => `    ${pascal(t)}("${t}", "${f}"),`);
  const out = [
    "package com.hengxin.hxui",
    "",
    "import androidx.compose.ui.graphics.Color",
    "",
    `// ${HEADER}`,
    "",
    "/** 语义令牌, 与协议 THEME_SEMANTIC 同名同序; field 是 AioaColors 的字段。 */",
    "enum class ThemeToken(val key: String, val field: String) {",
    ...enumRows,
    "}",
    "",
    "/** 语义令牌对应的颜色。 */",
    "operator fun AioaColors.get(t: ThemeToken): Color = when (t) {",
    ...fields.map(([t, f]) => `    ThemeToken.${pascal(t)} -> ${f}`),
    "}",
    "",
    "/** 语气 (与插件界面 ViewTone 同名, 颜色只表状态): text 是文字的语义令牌 (null 不着色), 与 Web KIT_TEXT 同表。 */",
    "enum class KitTone(val key: String, val text: ThemeToken?) {",
    ...entries(theme.tones.kit).map(([k, v]) => `    ${pascal(k)}("${k}", ${v.text === null ? "null" : `ThemeToken.${pascal(v.text)}`}),`),
    "}",
    "",
    `/** ${theme.tones.series.$comment}; 与 Web SERIES, 协议 THEME_SERIES 同序同色。 */`,
    `val THEME_SERIES: List<ThemeToken> = listOf(${seriesTokens(theme).map((t) => `ThemeToken.${pascal(t)}`).join(", ")})`,
    "",
    "/** 第 i 号系列色, 超出时循环; 插件界面的 series 与 Web seriesOf 取同一个令牌。 */",
    "fun AioaColors.series(i: Int): Color = this[THEME_SERIES[i.mod(THEME_SERIES.size)]]",
    "",
    "/** 按语义令牌改对应字段, 没给的沿用。 */",
    "fun AioaColors.assign(o: Map<ThemeToken, Color>): AioaColors = copy(",
    ...fields.map(([t, f]) => `    ${f} = o[ThemeToken.${pascal(t)}] ?: ${f},`),
    ")",
  ];
  for (const [group, colors] of Object.entries(theme.android.palette)) {
    const note = (k) => (colors.$notes?.[k] ? ` // ${colors.$notes[k]}` : "");
    out.push("", `/** ${colors.$comment}。 */`, `object ${group} {`, ...entries(colors).map(([k, v]) => `    val ${k} = ${ktColor(v)}${note(k)}`), "}");
  }
  const ap = theme.appearance;
  out.push("", `/** ${ap.$comment}; 与 Web APPEARANCE 同表。 */`, `val APPEARANCE_ACCENTS: List<Color> = listOf(${ap.accents.map(ktColor).join(", ")})`, `val APPEARANCE_RADIUS: List<Int> = listOf(${ap.radius.join(", ")})`);
  out.push("", "/** 库的默认皮肤: 只取锁定的 HX-UI (HxUi.VERSION), 语义令牌按 web.vars 落到 HX-UI 变量; 使用方的主题经 HxTheme 的 overrides 换掉它。 */", "val HxUiSkin = HxSkin(");
  for (const mode of ["light", "dark"]) out.push(`    ${mode} = AioaColors(`, ...hxSkinRows(theme, mode), "    ),");
  out.push(")", "");
  return out.join("\n");
}

function kotlinAioa(theme) {
  const legacyRows = entries(theme.legacy).map(([k, v]) => `    "${k}" to listOf(${v.map((t) => `ThemeToken.${pascal(t)}`).join(", ")}),`);
  const out = [
    "package com.hengxin.aioa.kit",
    "",
    "import androidx.compose.ui.graphics.Color",
    "import com.hengxin.hxui.*",
    "",
    `// ${HEADER}`,
    "",
    `/** ${theme.legacy.$comment}, 与协议 THEME_LEGACY 同表。 */`,
    "val THEME_LEGACY: Map<String, List<ThemeToken>> = mapOf(",
    ...legacyRows,
    ")",
    "",
    "/** 默认深色主题的语义令牌色值 (ARGB), 给不能用 Compose 的地方 (:link 进程画通知头像); const 编译期内联, 不加载 Compose 类。 */",
    "object ThemeDarkArgb {",
    ...darkArgb(theme),
    "}",
    "",
    "/** AIOA 默认主题: 外观没有取色与主题插件时的令牌。 */",
    "object Minimal {",
  ];
  for (const mode of ["light", "dark"]) {
    const rows = entries(theme.android[mode]).map(([f, v]) => `        ${f} = ${ktValue(mode, v)},`);
    out.push(`    // ${theme.android[mode].$comment}`, `    val ${mode} = AioaColors(`, ...rows, "    )");
  }
  out.push("}", "", "/** AIOA 的皮肤, 经 HxTheme(overrides = AioaSkin) 注入 HX-UI-KT。 */", "val AioaSkin = HxSkin(Minimal.light, Minimal.dark)");
  out.push("", "/** 默认圆角 (#533): 用户没改过时的外观圆角, 同 Web HX-UI --radius (check:theme 核对); 库的 DEFAULT_RADIUS 不是 AIOA 的默认。 */", `const val APPEARANCE_RADIUS_DEFAULT: Int = ${theme.appearance.radiusDefault}`, "");
  return out.join("\n");
}

function css(theme) {
  const block = (sel, vars) => [`${sel.join(",\n")} {`, ...vars.map(([k, v]) => `  ${k}: ${v};`), "}"];
  const semVars = entries(theme.web.vars).map(([t, vars]) => [`--${sem(t)}`, `var(${vars[0]})`]);
  const scopes = entries(theme.web.scopes);
  const out = [`/* ${HEADER} */`, "/* 语义令牌: 皮肤, 明暗与局部作用域里重新取值 */", ...block([":root", ".dark", "[data-theme]", ...scopes.map(([sel]) => sel)], semVars)];
  out.push("/* Tailwind 颜色 sem-*: Kit 只用这些类 (text-sem-text-muted, bg-sem-card) */", ...block(["@theme inline"], semVars.map(([v]) => [`--color-${v.slice(2)}`, `var(${v})`])));
  out.push(`/* ${theme.web.root.$comment} */`, ...block([":root"], entries(theme.web.root)));
  for (const [sel, vars] of scopes) out.push(`/* ${vars.$comment} */`, ...block([sel], entries(vars)));
  for (const [skin, modes] of Object.entries(theme.web.skins)) {
    const sel = `[data-theme="${skin}"]`;
    for (const [mode, vars] of Object.entries(modes)) {
      if (vars.$comment) out.push(`/* ${vars.$comment} */`);
      out.push(...block(mode === "all" ? [sel] : [`.${mode}${sel}`, `.${mode} ${sel}`], entries(vars).map(([k, v]) => [k, palValue(theme, v)])));
    }
  }
  return out.join("\n") + "\n";
}

const tsList = (vs) => `[${vs.map((v) => `"${v}"`).join(", ")}]`;

function protoTs(theme) {
  const tokens = entries(theme.tokens);
  return [
    `// ${HEADER}`,
    "",
    `/** AIOA 语义令牌 (#230): ${tokens.map(([, zh]) => zh).join(", ")}。 */`,
    `export const THEME_SEMANTIC = ${tsList(tokens.map(([t]) => t))} as const;`,
    "export type ThemeToken = (typeof THEME_SEMANTIC)[number];",
    "",
    `/** ${theme.locked.$comment}。 */`,
    `export const THEME_LOCKED = ${tsList(theme.locked.tokens)} as const satisfies readonly ThemeToken[];`,
    "",
    `/** ${theme.tones.series.$comment}; 两端的 series 色条按这个顺序取 (Web SERIES, 安卓 THEME_SERIES)。 */`,
    `export const THEME_SERIES = ${tsList(seriesTokens(theme))} as const satisfies readonly ThemeToken[];`,
    "",
    "/** 强调色上的字: 主题给了强调色没给字色时, 取这两个里对比度更高的那个 (安卓 MatColor.onAccent / light)。 */",
    `export const THEME_ON_ACCENT = ${tsList([theme.android.palette.MatColor.onAccent, theme.android.palette.MatColor.light])} as const;`,
    "",
    `/** ${theme.legacy.$comment}。 */`,
    "export const THEME_LEGACY = {",
    ...entries(theme.legacy).map(([k, v]) => `  ${k}: ${tsList(v)},`),
    "} as const satisfies Record<string, readonly ThemeToken[]>;",
    "export type ThemeLegacyToken = keyof typeof THEME_LEGACY;",
    "",
  ].join("\n");
}

function webTs(theme) {
  const ap = theme.appearance;
  return [
    `// ${HEADER}`,
    'import type { ThemeToken } from "@hx-aioa/protocol";',
    "",
    `/** ${theme.web.vars.$comment}。 */`,
    "export const THEME_VARS = {",
    ...entries(theme.web.vars).map(([k, v]) => `  ${k}: ${tsList(v)},`),
    "} as const satisfies Record<ThemeToken, readonly string[]>;",
    "",
    `/** ${ap.$comment}。 */`,
    "export const APPEARANCE = {",
    `  accents: ${tsList(ap.accents)},`,
    `  radius: [${ap.radius.join(", ")}],`,
    `  compactSpacing: "${ap.compactSpacing}",`,
    "} as const;",
    "",
    "/** HX-UI 的 data-theme 固定成这一个 (#780): 颜色只在 外观 → 强调色 选, 不再有第二处。 */",
    `export const HX_ACCENT = "${theme.web.accentPreset}" as const;`,
    "",
  ].join("\n");
}

function kitTs(theme) {
  const { palette, series, kit } = theme.tones;
  const kits = entries(kit);
  const row = (name, f) => kits.map(([k, v]) => `${k}: ${f(v)}`).join(", ");
  return [
    `// ${HEADER}`,
    "",
    `/** ${palette.$comment}。 */`,
    "export const TONE = {",
    ...entries(palette).map(([k, t]) => `  ${k}: "var(--${sem(t)})",`),
    "} as const;",
    "export type Tone = keyof typeof TONE;",
    `/** ${series.$comment}。 */`,
    `export const SERIES = [${series.order.map((t) => `TONE.${t}`).join(", ")}] as const;`,
    "",
    `/** ${kit.$comment}。 */`,
    `export type KitTone = ${kits.map(([k]) => `"${k}"`).join(" | ")};`,
    `export const KIT_TEXT: Record<KitTone, string> = { ${row("text", (v) => `"${v.text === null ? "" : `text-${sem(v.text)}`}"`)} };`,
    `export const KIT_DOT: Record<KitTone, string> = { ${row("dot", (v) => `TONE.${v.dot}`)} };`,
    ...["alert", "badge", "bar"].map((f) => `export const KIT_${f.toUpperCase()} = { ${row(f, (v) => `"${v[f]}"`)} } as const satisfies Record<KitTone, string>;`),
    "",
  ].join("\n");
}

export const render = (theme, hx) => ({
  [P.css]: css(theme),
  [P.webTs]: webTs(theme),
  [P.kitTs]: kitTs(theme),
  [P.protoTs]: protoTs(theme),
  ...(hx.tokens.seed ? { [P.seedTs]: seedTs(theme, hx.tokens, HEADER), [P.seedFixture]: deriveFixture(theme, hx.tokens), [P.seedKt]: seedKt(theme, hx.tokens, HEADER) } : {}),
  [P.kt]: kotlin(theme),
  [P.aioaKt]: kotlinAioa(theme),
  [P.hxKt]: tokensKt(hx.kt.tokens, hx.lock.skin),
  [P.hxVariantsKt]: variantsKt(hx.kt.components),
  [P.doc]: themeDoc(theme, hx),
});

// Kit 只读语义令牌 (#497): 不引 HX-UI 颜色变量, 不用 HX-UI 颜色类 (text-muted-foreground), 改用 sem-* 类与 TONE
const KIT_VAR = /var\(\s*--([a-z][a-z0-9-]*)/g;
const KIT_CLASS = /(?<![\w-])(?:[\w-]+:)*(?:text|bg|border(?:-[trblxyse])?|ring|ring-offset|fill|stroke|outline|divide|from|via|to|shadow|decoration|caret|accent|placeholder)-([a-z][a-z0-9-]*?)(?=[\s"'`/}\]):]|$)/gm;
const DECL = [/(?<![\w-])--([a-z][a-z0-9-]*)\s*:/g, /["'`]--([a-z][a-z0-9-]*)["'`]\s*:/g, /setProperty\(\s*["'`]--([a-z][a-z0-9-]*)/g];

/** 端内: Web 不手写 HX-UI 主题变量, 安卓默认主题不写死颜色, 色板与默认主题只在生成物里。 */
export function lint(files, webVars, seedVars = new Set(), seedWriters = []) {
  const errs = [];
  for (const [path, text] of files) {
    if (path === P.css) continue;
    if (path.startsWith(P.webSrc)) {
      const decl = new Set(DECL.flatMap((re) => [...text.matchAll(re)].map((m) => m[1])));
      for (const n of [...decl].filter((n) => webVars.has(n) && !seedVars.has(n))) errs.push(`${path}: 手写了 HX-UI 主题变量 --${n}, 改 design/theme.json`);
      // seed 输入变量只许切点 ui.theme.apply 的宿主写 (web.seedVars.writers)
      if (!seedWriters.includes(path)) for (const n of [...decl].filter((n) => seedVars.has(n))) errs.push(`${path}: 写了 seed 输入变量 --${n}, 只许 ${seedWriters.join(" ")} 写`);
      if (path.startsWith(P.webKit)) {
        const hx = (n) => webVars.has(n) || (n.endsWith("-") && [...webVars].some((v) => v.startsWith(n)));
        for (const n of new Set([...text.matchAll(KIT_VAR)].map((m) => m[1]).filter(hx))) errs.push(`${path}: Kit 引用了 HX-UI 变量 --${n}, 改用 --sem-* 或 TONE`);
        for (const m of new Set([...text.matchAll(KIT_CLASS)].filter((m) => hx(m[1])).map((m) => m[0]))) errs.push(`${path}: Kit 用了 HX-UI 颜色类 ${m}, 改用 sem-* 类`);
      }
    } else if (path.endsWith(".kt") && !KT_GENERATED().includes(path)) {
      if (KT_GUARDED.includes(path)) {
        if (/Color\(0x/.test(text)) errs.push(`${path}: 默认主题写死了颜色, 改 design/theme.json`);
        if (/\bHxUi\./.test(text)) errs.push(`${path}: 默认主题直接取了 HX-UI 变量, 改 design/theme.json`);
      }
      for (const o of KT_OWNED) if (new RegExp(`\\b(?:object|enum class) ${o}\\b`).test(text)) errs.push(`${path}: ${o} 只能由 design/theme.json 生成`);
      if (path.startsWith(KIT) && /\b(?:Minimal|AioaSkin|ThemeDarkArgb|THEME_LEGACY)\b/.test(text)) errs.push(`${path}: HX-UI-KT 只认 HX-UI, AIOA 的主题经 HxTheme 的 overrides 注入, 不进 :hxui`);
    }
  }
  return errs;
}

function walk(dir, exts, out = []) {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}

function context() {
  const tokens = JSON.parse(read(P.hxTokens));
  const lock = JSON.parse(read(P.lock));
  const skin = tokens.skins[lock.skin] ?? { light: {}, dark: {} };
  const components = JSON.parse(read(P.hxComponents));
  const ktVer = ktHxVersion(read(P.hxKt));
  const kt = !ktVer || ktVer === tokens.version ? { tokens, components } : hxUiDist(ktVer);
  return {
    hx: { tokens, components, lock, webPkg: JSON.parse(read(P.webPkg)), kt },
    webVars: hxNames(tokens),
    seedVars: seedInputVars(tokens),
    webSkins: new Set(Object.keys(tokens.skins)),
    androidHx: new Set([...Object.keys(skin.light), ...Object.keys(skin.dark)]),
    aioaFields: colorFields(read(P.tokensKt)),
  };
}

function check(theme, ctx, files) {
  const errs = [...lockErrors(ctx.hx.lock, ctx.hx.webPkg, ctx.hx.tokens), ...ktLagErrors(ctx.hx.kt, ctx.hx.tokens, ctx.hx.lock.skin), ...validate(theme, ctx)];
  if (errs.length) return errs;
  for (const [p, text] of Object.entries(render(theme, ctx.hx)))
    if (files.get(p) !== text) errs.push(p.startsWith(KIT) ? `${p.slice(p.lastIndexOf("/") + 1)} 不是最新: HX-UI-KT ${hxUiKtVersion()} 里的这份与 design/theme.json 对不上, 去 HengXin666/HX-UI-KT 改并发版, 再改 hxUiKt 版本` : `${p} 不是最新, 运行 pnpm run gen:theme`);
  errs.push(...compareErrors(compareRows(theme, ctx.hx.tokens, ctx.hx.lock.skin)));
  errs.push(...radiusErrors(theme, compareRadius(theme, ctx.hx.tokens)));
  return [...errs, ...lint(files, ctx.webVars, ctx.seedVars, theme.web.seedVars.writers)];
}

function repoFiles() {
  const paths = [...walk(P.webSrc, [".css", ".ts", ".tsx"]), ...walk(KIT, [".kt"]), ...walk(BIZ, [".kt"]), P.protoTs, P.doc, P.seedTs, P.seedFixture, P.seedKt].filter((p) => p === P.protoTs || existsSync(join(ROOT, p)));
  return new Map(paths.map((p) => [p, read(p)]));
}

function selfTest(theme, ctx, files) {
  const base = check(theme, ctx, files);
  const withHx = (f) => (t, files, c) => f(c.hx);
  const cases = [
    ["生成物过期", (t, f) => f.set(P.webTs, f.get(P.webTs) + "\n"), "不是最新"],
    ["HX-UI 生成物过期", (t, f) => f.set(P.hxKt, f.get(P.hxKt) + "\n"), "HxUiTokens.kt 不是最新"],
    ["锁版本与 Web 依赖不一致", withHx((hx) => (hx.lock.version = "2.3.0")), "client/web/package.json 的 @hx/ui"],
    ["装上的 HX-UI 不是锁定版本", withHx((hx) => (hx.tokens.version = "2.3.0")), "运行 pnpm install"],
    ["Web 指向不存在的 HX-UI 变量", (t) => (t.web.vars.card = ["--crad"]), "--crad 不是 HX-UI 的变量"],
    ["皮肤覆盖不存在的 HX-UI 变量", (t) => (t.web.skins.ink = { all: { "--bakground": "#000" } }), "--bakground 不是 HX-UI 的变量"],
    ["安卓指向不存在的 HX-UI 变量", (t) => (t.android.light.border = "hx.boder"), "hx.boder 不是 HX-UI 的变量"],
    ["安卓指向不存在的字段", (t) => (t.android.fields.card = "surfce"), "AioaColors 没有字段 surfce"],
    ["语义名两端不齐", (t) => delete t.web.vars.info, "web.vars 的令牌与 tokens 不一致"],
    ["Web CSS 手写主题变量", (t, f) => f.set(`${P.webSrc}/x.css`, '.dark [data-theme="ink"] { --card: #000; }'), "x.css: 手写了 HX-UI 主题变量 --card"],
    ["Web TS 手写主题变量", (t, f) => f.set(`${P.webSrc}/x.tsx`, 'el.style.setProperty("--primary", c);'), "x.tsx: 手写了 HX-UI 主题变量 --primary"],
    ["Web 内联样式手写主题变量", (t, f) => f.set(`${P.webSrc}/y.tsx`, '<div style={{ "--chart-1": c }} />'), "y.tsx: 手写了 HX-UI 主题变量 --chart-1"],
    ["Kit 引用 HX-UI 变量", (t, f) => f.set(`${P.webKit}x.tsx`, '<line stroke="var(--border)" />'), "Kit 引用了 HX-UI 变量 --border"],
    ["Kit 拼 HX-UI 变量", (t, f) => f.set(`${P.webKit}x.tsx`, "const c = `var(--chart-${i})`;"), "Kit 引用了 HX-UI 变量 --chart-"],
    ["Kit 用 HX-UI 颜色类", (t, f) => f.set(`${P.webKit}x.tsx`, '<p className="hover:text-muted-foreground/80" />'), "Kit 用了 HX-UI 颜色类 hover:text-muted-foreground"],
    ["tone 指向不存在的语义令牌", (t) => (t.tones.palette.primary = "infoo"), "tones.palette.primary 指向不存在的语义令牌 infoo"],
    ["默认主题写死颜色", (t, f) => f.set(P.tokensKt, f.get(P.tokensKt) + "\nval x = Color(0xFF000000)\n"), "Tokens.kt: 默认主题写死了颜色"],
    ["琉璃写死颜色", (t, f) => f.set(P.liuliKt, f.get(P.liuliKt) + "\nval x = Color(0xFF0B0B0B)\n"), "Liuli.kt: 默认主题写死了颜色"],
    ["外观色表写死颜色", (t, f) => f.set(P.controlsKt, f.get(P.controlsKt) + "\nval x = Color(0xFF10A37F)\n"), "Controls.kt: 默认主题写死了颜色"],
    ["Web 覆盖指向不存在的色板", (t) => (t.web.skins.ink.dark["--card"] = "Graphite.g9"), "Graphite.g9 不在 android.palette 里"],
    ["图表直接取 HX-UI 变量", (t, f) => f.set(P.chartKt, f.get(P.chartKt) + "\nval x = HxUi.dark.chart2\n"), "ChartPalette.kt: 默认主题直接取了 HX-UI 变量"],
    ["安卓字段缺了", (t) => (t.android.fields.info = null), "AioaColors 没有字段 null"],
    ["端内另写色板", (t, f) => f.set(`${KIT}/Material.kt`, "object Graphite { }"), "Graphite 只能由 design/theme.json 生成"],
    ["AIOA 主题写进 HX-UI-KT", (t, f) => f.set(`${KIT}/Kit.kt`, "val skin = AioaSkin"), "HX-UI-KT 只认 HX-UI"],
    ["升 HX-UI 改了 HX-UI-KT 已有的颜色", withHx((hx) => { hx.kt = { ...structuredClone(hx.kt), tokens: { ...structuredClone(hx.kt.tokens), version: "0.0.0" } }; hx.tokens.skins[hx.lock.skin].dark.background = "#123456"; }), "已有的 ink.dark.background"],
    ["端内另写 tone 表", (t, f) => f.set(`${KIT}/KitTypes.kt`, "enum class KitTone { Default }"), "KitTone 只能由 design/theme.json 生成"],
    ["锁定的不是语义令牌", (t) => t.locked.tokens.push("succes"), "locked 里的 succes 不是语义令牌"],
    ["契约文档过期", (t, f) => f.set(P.doc, ""), "docs/api/theme.md 不是最新"],
    ["seed 生成物过期", (t, f) => f.set(P.seedTs, ""), "theme-seed.gen.ts 不是最新"],
    ["seed 默认少写一个", (t) => delete t.seed.default.dark.codeBg, "seed.default.dark 要按 HX-UI 的顺序写齐"],
    ["seed 指向不存在的令牌", (t) => (t.seed.map.link = ["infoo"]), "seed.map.link 指向不存在的令牌 infoo"],
    ["宿主以外写 seed 输入变量", (t, f) => f.set(`${P.webSrc}/z.tsx`, 'el.style.setProperty("--hx-seed-accent", c);'), "z.tsx: 写了 seed 输入变量 --hx-seed-accent"],
    ["HX-UI 没有 seed 段", withHx((hx) => delete hx.tokens.seed), "没有 seed 段"],
    ["两端色值不同没写原因", (t) => (t.android.light.background = "#123456"), "compare: background light 两端不同"],
    ["两端已一致还留着原因", (t) => (t.compare.reasons.info = { light: "x" }), "compare.reasons.info.light: 两端已一致"],
    ["默认圆角两端不同没写原因", (t) => (t.appearance.radiusDefault = 16), "compare: radius 默认圆角两端不同"],
    ["默认圆角已一致还留着原因", (t) => (t.compare.reasons.radius = { default: "x" }), "compare.reasons.radius.default: 默认圆角两端已一致"],
    ["默认圆角不在可选里", (t) => (t.appearance.radiusDefault = 13), "appearance.radiusDefault 13 不在"],
  ];
  let bad = 0;
  for (const [name, mutate, want] of cases) {
    const t = structuredClone(theme);
    const f = new Map(files);
    const c = { ...ctx, hx: structuredClone(ctx.hx) };
    mutate(t, f, c);
    const errs = check(t, c, f);
    const ok = errs.some((e) => e.includes(want)) && !base.some((e) => e.includes(want));
    if (!ok) bad++;
    console.log(`${ok ? "通过" : "失败"} ${name}: ${errs.find((e) => e.includes(want)) ?? errs.join(" | ")}`);
  }
  if (bad) process.exit(1);
  console.log(`check:theme 自测 ${cases.length} 项通过`);
}

const theme = JSON.parse(read(P.theme));
const ctx = context();
const arg = process.argv[2];
if (arg === "--self-test") selfTest(theme, ctx, repoFiles());
else if (arg === "--check") {
  const errs = check(theme, ctx, repoFiles());
  if (errs.length) {
    console.error(errs.join("\n"));
    process.exit(1);
  }
  console.log("主题令牌一致");
} else {
  const errs = [...lockErrors(ctx.hx.lock, ctx.hx.webPkg, ctx.hx.tokens), ...ktLagErrors(ctx.hx.kt, ctx.hx.tokens, ctx.hx.lock.skin), ...validate(theme, ctx)];
  if (errs.length) {
    console.error(errs.join("\n"));
    process.exit(1);
  }
  const out = Object.entries(render(theme, ctx.hx));
  // 库里的生成物不在本仓: 对不上就提示去 HX-UI-KT 发版
  for (const [p, text] of out) if (p.startsWith(KIT) && read(p) !== text) console.warn(`${p.slice(p.lastIndexOf("/") + 1)} 与 HX-UI-KT ${hxUiKtVersion()} 对不上, 去 HengXin666/HX-UI-KT 改并发版`);
  const mine = out.filter(([p]) => !p.startsWith(KIT));
  for (const [p, text] of mine) writeFileSync(join(ROOT, p), text);
  console.log(`已生成: ${mine.map(([p]) => p).join(", ")}`);
}
