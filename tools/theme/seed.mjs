// gen-theme 的一部分: seed 主题 (hxTheme 1, HX-UI data-skin=seed)。名字, 输入变量, 默认对比度与推导都取锁定 HX-UI 的 tokens.json seed 段,
// design/theme.json 的 seed 段只写 AIOA 的 core: 默认主题与 seed -> 语义令牌表; 生成协议 theme-seed.gen.ts 与三端共用的推导样例 derive.json
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
export const SEED_FORMULA = "hx-ui-seed/2";
export const SEED_TS = "protocol/src/v1/theme-seed.gen.ts";
export const SEED_FIXTURE = "protocol/fixtures/theme/derive.json";
export const SEED_KT = "client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit/AioaThemeSeed.kt";
const HX_SEED_FN = "client/web/node_modules/@hx/ui/dist/hooks/seed-theme.js";
const SEED_HEX = /^#(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;
const MODES = ["dark", "light"];
// 推导样例里 AIOA 默认主题再取的两档对比度 (两端各自实现推导时核最极端的两头)
const EDGE_CONTRASTS = [0, 1];

const entries = (o) => Object.entries(o ?? {}).filter(([k]) => !k.startsWith("$"));
const tsList = (vs) => `[${vs.map((v) => JSON.stringify(v)).join(", ")}]`;
const seedRows = (seeds, keys, pad) => keys.map((k) => `${pad}${k}: "${seeds[k].toUpperCase()}",`);

// HX-UI 的推导纯函数 (deriveSeedTokens), 只在装了带 seed 段的 HX-UI 时有
const hxFns = existsSync(join(ROOT, HX_SEED_FN)) ? await import(pathToFileURL(join(ROOT, HX_SEED_FN)).href) : null;

/** seed 皮肤的输入变量 (不带 --): 14 个 --hx-seed-*, 对比度, 字号; 只许 web.seedVars.writers 写。 */
export function seedInputVars(tokens) {
  const s = tokens.seed;
  if (!s) return new Set();
  return new Set([...Object.values(s.vars), s.contrastVar, tokens.material?.fontSizeVar].filter(Boolean).map((v) => v.replace(/^--/, "")));
}

/** theme.json 的 seed 段与锁定 HX-UI 的 seed 段对得上。 */
export function seedErrors(theme, tokens, webVars, fileExists = (p) => existsSync(join(ROOT, p))) {
  const errs = [];
  const s = tokens.seed;
  if (!s) return [`HX-UI ${tokens.version} 没有 seed 段, seed 主题要 HX-UI 2.33.0 起`];
  if (s.formula !== SEED_FORMULA) errs.push(`HX-UI seed 公式是 ${s.formula}, 这里只认 ${SEED_FORMULA}`);
  const seed = theme.seed;
  const semantic = new Set(entries(theme.tokens).map(([t]) => t));
  const own = entries(seed.tokens);
  for (const [t, d] of own) {
    if (semantic.has(t)) errs.push(`seed.tokens.${t} 已是语义令牌`);
    if (!webVars.has(d.var.replace(/^--/, ""))) errs.push(`seed.tokens.${t}: ${d.var} 不是 HX-UI 的变量`);
  }
  for (const mode of MODES) {
    const got = entries(seed.default[mode]).map(([k]) => k).join(",");
    if (got !== s.keys.join(",")) errs.push(`seed.default.${mode} 要按 HX-UI 的顺序写齐 ${s.keys.length} 个 seed: ${s.keys.join(", ")}`);
    for (const [k, v] of entries(seed.default[mode])) if (!SEED_HEX.test(v)) errs.push(`seed.default.${mode}.${k}: ${v} 不是 #RRGGBB(AA)`);
  }
  if (entries(seed.map).map(([k]) => k).join(",") !== s.keys.join(",")) errs.push(`seed.map 要按 HX-UI 的顺序写齐 ${s.keys.length} 个 seed`);
  for (const [k, ts] of entries(seed.map)) for (const t of ts) if (!semantic.has(t) && !seed.tokens[t]) errs.push(`seed.map.${k} 指向不存在的令牌 ${t}`);
  if (!seed.sizes.includes(seed.size)) errs.push(`seed.size ${seed.size} 不在 seed.sizes 里`);
  for (const w of theme.web.seedVars.writers) if (!fileExists(w)) errs.push(`web.seedVars.writers: ${w} 不存在`);
  return errs;
}

export function seedTs(theme, tokens, header) {
  const s = tokens.seed;
  const seed = theme.seed;
  const modes = (o, pad) => MODES.flatMap((m) => [`${pad}${m}: {`, ...seedRows(o[m], s.keys, `${pad}  `), `${pad}},`]);
  return [
    `// ${header}`,
    'import type { ThemeMode, ThemeSeed, ThemeSeeds } from "./plugin-theme-color";',
    "",
    `/** seed 推导公式与它出自的 HX-UI 版本 (tokens.json 的 seed 段)。 */`,
    `export const HX_SEED_FORMULA = "${s.formula}";`,
    `export const HX_SEED_VERSION = "${tokens.version}";`,
    "",
    "/** seed -> HX-UI seed 皮肤的输入变量 (切点 ui.theme.apply 写到根元素)。 */",
    "export const SEED_VARS = {",
    ...s.keys.map((k) => `  ${k}: "${s.vars[k]}",`),
    "} as const satisfies Record<ThemeSeed, string>;",
    `export const SEED_CONTRAST_VAR = "${s.contrastVar}";`,
    `export const SEED_FONT_SIZE_VAR = "${tokens.material.fontSizeVar}";`,
    `export const SEED_MATERIAL_ATTR = "${tokens.material.attribute}";`,
    `export const SEED_DEFAULT_CONTRAST = ${s.contrast};`,
    "",
    "/** HX-UI seed 皮肤自己的默认 seed: 合成链最里层。 */",
    "export const HX_SEED_DEFAULTS: Record<ThemeMode, ThemeSeeds> = {",
    ...modes(s.defaults, "  "),
    "};",
    "",
    "/** AIOA 的 core: 默认主题 (design/theme.json seed.default), 盖在 HX-UI 默认上。 */",
    "export const THEME_SEED_DEFAULT: Record<ThemeMode, ThemeSeeds> = {",
    ...modes(seed.default, "  "),
    "};",
    "",
    `/** ${seed.map.$comment}。 */`,
    "export const SEED_SEMANTIC = {",
    ...entries(seed.map).map(([k, v]) => `  ${k}: ${tsList(v)},`),
    "} as const satisfies Record<ThemeSeed, readonly string[]>;",
    `/** ${seed.tokens.$comment}。 */`,
    "export const SEED_TOKENS = {",
    ...entries(seed.tokens).map(([t, d]) => `  ${t}: { zh: "${d.zh}", var: "${d.var}" },`),
    "} as const;",
    "",
    "/** 用户层可选字号与默认字号 (px)。 */",
    `export const THEME_SIZES = ${tsList(seed.sizes)} as const;`,
    "export type ThemeSize = (typeof THEME_SIZES)[number];",
    `export const THEME_SIZE_DEFAULT: ThemeSize = ${seed.size};`,
    "",
  ].join("\n");
}

/** 安卓的同一份 (A1): 合成链底两层 (HX-UI 默认, core: 默认) 与输入变量名, 安卓 ThemeResolve 读它, 不手抄色值。 */
export function seedKt(theme, tokens, header) {
  const s = tokens.seed;
  const seed = theme.seed;
  const kv = (o, pad) => s.keys.map((k) => `${pad}"${k}" to "${o[k].toUpperCase()}",`);
  const modes = (o) => MODES.flatMap((m) => [`        "${m}" to mapOf(`, ...kv(o[m], "            "), "        ),"]);
  return [
    `// ${header}`,
    "package com.hengxin.aioa.kit",
    "",
    "/** seed 主题的底 (同协议 theme-seed.gen.ts): 切点 ui.theme.resolve 合成链最里两层与 ui.theme.apply 的输入变量名。 */",
    "object AioaThemeSeed {",
    `    const val VERSION = "${tokens.version}"`,
    `    const val CONTRAST_DEFAULT = ${s.contrast}`,
    `    val SIZES = listOf(${seed.sizes.join(", ")})`,
    `    const val SIZE_DEFAULT = ${seed.size}`,
    `    const val CONTRAST_VAR = "${s.contrastVar}"`,
    `    const val FONT_SIZE_VAR = "${tokens.material.fontSizeVar}"`,
    `    const val MATERIAL_ATTR = "${tokens.material.attribute}"`,
    "    val VARS: Map<String, String> = mapOf(",
    ...s.keys.map((k) => `        "${k}" to "${s.vars[k]}",`),
    "    )",
    "    /** HX-UI seed 皮肤自己的默认 seed。 */",
    "    val HX: Map<String, Map<String, String>> = mapOf(",
    ...modes(s.defaults),
    "    )",
    "    /** AIOA 的 core: 默认主题 (design/theme.json seed.default)。 */",
    "    val DEFAULT: Map<String, Map<String, String>> = mapOf(",
    ...modes(seed.default),
    "    )",
    "}",
    "",
  ].join("\n");
}

/** 推导样例: HX-UI 自带的两组 (tokens.json 的 defaults -> derived) 加 AIOA 默认主题各档对比度, 两端实现推导时逐项核 (ΔE < 1); 带上 seed.chart (强调色近灰时的固定图表色板)。 */
export function deriveFixture(theme, tokens) {
  const s = tokens.seed;
  const cases = MODES.map((mode) => ({ name: `HX-UI 默认 ${mode}`, mode, contrast: s.contrast, seeds: s.defaults[mode], tokens: s.derived[mode] }));
  if (hxFns) {
    for (const mode of MODES) {
      for (const contrast of [s.contrast, ...EDGE_CONTRASTS]) {
        const seeds = Object.fromEntries(entries(theme.seed.default[mode]));
        cases.push({ name: `AIOA 默认 ${mode} 对比度 ${contrast}`, mode, contrast, seeds, tokens: hxFns.deriveSeedTokens(seeds, contrast) });
      }
    }
  }
  const doc = { $comment: `由 tools/gen-theme.mjs 从 HX-UI ${tokens.version} 的 seed 段 (${s.formula}) 与 design/theme.json seed.default 生成, 请勿手改; 协议 (server/test/theme-resolve.test.ts) 与安卓推导读同一份`, formula: s.formula, hxUi: tokens.version, ...(s.chart ? { chart: s.chart } : {}), cases };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** docs/api/theme.md 里 seed 主题一节。 */
export function seedDoc(theme, tokens) {
  const s = tokens.seed;
  if (!s) return [];
  const seed = theme.seed;
  const row = (cells) => `| ${cells.join(" | ")} |`;
  return [
    "## seed 主题 (hxTheme 1)",
    "",
    `主题插件只写 14 个 seed, 其余令牌由 HX-UI seed 皮肤 (\`data-skin="seed"\`, 公式 \`${s.formula}\`) 推导; 宿主只写下表的输入变量与 \`${s.contrastVar}\` (0..1, 默认 ${s.contrast}), 写入点只有 ${theme.web.seedVars.writers.map((w) => `\`${w}\``).join(" ")}`,
    "",
    "合成顺序两端相同 (切点 `ui.theme.resolve`, 协议 `resolveTheme`): HX-UI seed 皮肤 -> `core:` 默认 seed -> 选中主题 (含 `extends` 链, 父在内层) -> 用户层 -> 无障碍保护 (减少透明度时面不透明, blur 0; 减少动效时 motionScale 0); 结果经 `ui.theme.apply` (协议 `applyTheme`) 落成根元素的变量与属性",
    "",
    row(["seed", "输入变量", "落到的令牌", "默认深", "默认浅"]),
    row(["---", "---", "---", "---", "---"]),
    ...s.keys.map((k) => row([`\`${k}\``, `\`${s.vars[k]}\``, seed.map[k].map((t) => (seed.tokens[t] ? `\`${t}\` (${seed.tokens[t].zh}, \`${seed.tokens[t].var}\`)` : `\`${t}\``)).join(" "), seed.default.dark[k], seed.default.light[k]])),
    "",
    `用户层字号可选 ${seed.sizes.join(" / ")}, 默认 ${seed.size}, 写 \`${tokens.material.fontSizeVar}\``,
    "",
  ];
}
