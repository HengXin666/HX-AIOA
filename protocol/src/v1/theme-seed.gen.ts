// 由 tools/gen-theme.mjs 从 design/theme.json 生成, 请勿手改
import type { ThemeMode, ThemeSeed, ThemeSeeds } from "./plugin-theme-color";

/** seed 推导公式与它出自的 HX-UI 版本 (tokens.json 的 seed 段)。 */
export const HX_SEED_FORMULA = "hx-ui-seed/1";
export const HX_SEED_VERSION = "2.32.0";

/** seed -> HX-UI seed 皮肤的输入变量 (切点 ui.theme.apply 写到根元素)。 */
export const SEED_VARS = {
  canvas: "--hx-seed-canvas",
  sidebar: "--hx-seed-sidebar",
  sheet: "--hx-seed-sheet",
  card: "--hx-seed-card",
  border: "--hx-seed-border",
  text: "--hx-seed-text",
  textMuted: "--hx-seed-text-muted",
  accent: "--hx-seed-accent",
  accentText: "--hx-seed-accent-text",
  link: "--hx-seed-link",
  success: "--hx-seed-success",
  warning: "--hx-seed-warning",
  danger: "--hx-seed-danger",
  codeBg: "--hx-seed-code-bg",
} as const satisfies Record<ThemeSeed, string>;
export const SEED_CONTRAST_VAR = "--hx-contrast";
export const SEED_FONT_SIZE_VAR = "--hx-font-size";
export const SEED_MATERIAL_ATTR = "data-material";
export const SEED_DEFAULT_CONTRAST = 0.5;

/** HX-UI seed 皮肤自己的默认 seed: 合成链最里层。 */
export const HX_SEED_DEFAULTS: Record<ThemeMode, ThemeSeeds> = {
  dark: {
    canvas: "#17181A",
    sidebar: "#17181A",
    sheet: "#1D1E20",
    card: "#222325",
    border: "#E6E6E317",
    text: "#E6E6E3",
    textMuted: "#A1A2A1",
    accent: "#5ED3C3",
    accentText: "#091110",
    link: "#5BCEE6",
    success: "#63CA84",
    warning: "#EBB353",
    danger: "#F26966",
    codeBg: "#1A1B1D",
  },
  light: {
    canvas: "#F0F0EF",
    sidebar: "#F0F0EF",
    sheet: "#FAFAF9",
    card: "#FDFDFD",
    border: "#1C1D1F1C",
    text: "#1C1D1F",
    textMuted: "#505152",
    accent: "#0B7D70",
    accentText: "#F2FDFB",
    link: "#007182",
    success: "#008942",
    warning: "#BB7400",
    danger: "#D02B31",
    codeBg: "#EDEDED",
  },
};

/** AIOA 的 core: 默认主题 (design/theme.json seed.default), 盖在 HX-UI 默认上。 */
export const THEME_SEED_DEFAULT: Record<ThemeMode, ThemeSeeds> = {
  dark: {
    canvas: "#181C22",
    sidebar: "#181C22",
    sheet: "#1D2127",
    card: "#25292F",
    border: "#363940",
    text: "#EDEEF2",
    textMuted: "#ACB1BA",
    accent: "#FFFFFF",
    accentText: "#0D0D0D",
    link: "#4BA3F7",
    success: "#42C070",
    warning: "#F5AE39",
    danger: "#FC5855",
    codeBg: "#181C22",
  },
  light: {
    canvas: "#F9F9F9",
    sidebar: "#F9F9F9",
    sheet: "#FFFFFF",
    card: "#FFFFFF",
    border: "#E4E4E4",
    text: "#0D0D0D",
    textMuted: "#6B6B70",
    accent: "#0D0D0D",
    accentText: "#FFFFFF",
    link: "#1289E7",
    success: "#16A356",
    warning: "#BB7400",
    danger: "#DF2225",
    codeBg: "#F4F4F4",
  },
};

/** seed -> 语义令牌 (或上面 seed 专有令牌), 两端同一张表。 */
export const SEED_SEMANTIC = {
  canvas: ["canvas"],
  sidebar: ["sidebar"],
  sheet: ["background"],
  card: ["card", "popover"],
  border: ["border"],
  text: ["text"],
  textMuted: ["textMuted"],
  accent: ["accent"],
  accentText: ["onAccent"],
  link: ["info"],
  success: ["success"],
  warning: ["warning"],
  danger: ["danger"],
  codeBg: ["codeBg"],
} as const satisfies Record<ThemeSeed, readonly string[]>;
/** 只在 seed 主题里有的令牌: 外壳底与代码底 (旧语义令牌表没有, 安卓 AioaColors 等 HX-UI-KT 跟进); 值是 HX-UI 变量。 */
export const SEED_TOKENS = {
  canvas: { zh: "外壳底", var: "--canvas" },
  codeBg: { zh: "代码底", var: "--code-bg" },
} as const;

/** 用户层可选字号与默认字号 (px)。 */
export const THEME_SIZES = [12, 13, 14, 15] as const;
export type ThemeSize = (typeof THEME_SIZES)[number];
export const THEME_SIZE_DEFAULT: ThemeSize = 14;
