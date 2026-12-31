import { THEME_ON_ACCENT, contrast } from "./theme";

// 主题插件 (hxTheme 1) 的颜色算法: OKLab / OKLCH 换算, 半透明叠色, 3 色扩成 14 个 seed, 对比度检查; 纯函数, 两端与服务端共用一份
export const THEME_SEEDS = ["canvas", "sidebar", "sheet", "card", "border", "text", "textMuted", "accent", "accentText", "link", "success", "warning", "danger", "codeBg"] as const;
export type ThemeSeed = (typeof THEME_SEEDS)[number];
export type ThemeSeeds = Record<ThemeSeed, string>;
export const THEME_MODES = ["dark", "light"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
/** 语义色 (#214 锁定): 主题写了也只在色相离标准色相 SEMANTIC_HUE_TOLERANCE 度以内且对 sheet 对比度达标时采用。 */
export const THEME_SEMANTIC_SEEDS = ["success", "warning", "danger"] as const satisfies readonly ThemeSeed[];
export const SEMANTIC_HUE: Record<(typeof THEME_SEMANTIC_SEEDS)[number], number> = { success: 145, warning: 80, danger: 25 };
export const SEMANTIC_HUE_TOLERANCE = 25;
// 对比度门槛 (WCAG AA): 正文 4.5, 强调色这类控件填充 3
export const CONTRAST_TEXT = 4.5;
export const CONTRAST_UI = 3;
// 半透明的 canvas 叠在什么上面算 (没有壁纸遮罩色时)
const MODE_BASE: Record<ThemeMode, string> = { dark: "#000000", light: "#FFFFFF" };

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const HEX = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;
export const isHexColor = (v: unknown): v is string => typeof v === "string" && HEX.test(v);

type Rgb = [number, number, number];
export type Oklch = { l: number; c: number; h: number };

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const rgbOf = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const alphaOf = (hex: string): number => (hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1);
const byte = (c: number) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0").toUpperCase();
const hexOf = (rgb: Rgb): string => `#${rgb.map(byte).join("")}`;

function oklab(hex: string): Rgb {
  const [r, g, b] = rgbOf(hex).map(toLin) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function linFromOklab([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** #RRGGBB(AA) -> OKLCH (h 单位度); 透明度不看。 */
export function toOklch(hex: string): Oklch {
  const [l, a, b] = oklab(hex);
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return { l, c: Math.hypot(a, b), h: h < 0 ? h + 360 : h };
}

const GAMUT_EPS = 1e-4;
const inGamut = (rgb: Rgb) => rgb.every((x) => x >= -GAMUT_EPS && x <= 1 + GAMUT_EPS);
const CHROMA_STEP = 0.004;

/** OKLCH -> #RRGGBB; 超出 sRGB 时降彩度直到放得下 (色相与亮度不变)。 */
export function fromOklch({ l, c, h }: Oklch): string {
  const lum = Math.min(1, Math.max(0, l));
  let chroma = Math.max(0, c);
  const rad = (h * Math.PI) / 180;
  let lin = linFromOklab([lum, chroma * Math.cos(rad), chroma * Math.sin(rad)]);
  while (!inGamut(lin) && chroma > 0) {
    chroma = Math.max(0, chroma - CHROMA_STEP);
    lin = linFromOklab([lum, chroma * Math.cos(rad), chroma * Math.sin(rad)]);
  }
  return hexOf(lin.map(toSrgb) as Rgb);
}

/** 在 OKLab 里混色: t = 0 是 a, t = 1 是 b (对应 color-mix(in oklab, ...))。 */
export function mixOklab(a: string, b: string, t: number): string {
  const x = oklab(a);
  const y = oklab(b);
  return hexOf(linFromOklab(x.map((v, i) => v + (y[i]! - v) * t) as Rgb).map(toSrgb) as Rgb);
}

/** 半透明色叠到不透明底上 (浏览器的 sRGB 叠法), 得到 #RRGGBB。 */
export function over(fg: string, bg: string): string {
  const a = alphaOf(fg);
  const f = rgbOf(fg);
  const b = rgbOf(bg);
  return hexOf(f.map((v, i) => v * a + b[i]! * (1 - a)) as Rgb);
}

const hueGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/** 两个面叠好后的不透明色: canvas 叠在模式底色 (或壁纸遮罩色) 上, 其余面叠在 canvas 上。 */
export function solidSurfaces(seeds: ThemeSeeds, mode: ThemeMode, under?: string): Record<"canvas" | "sidebar" | "sheet" | "card" | "codeBg", string> {
  const canvas = over(seeds.canvas, under ? over(under, MODE_BASE[mode]) : MODE_BASE[mode]);
  return { canvas, sidebar: over(seeds.sidebar, canvas), sheet: over(seeds.sheet, canvas), card: over(seeds.card, over(seeds.sheet, canvas)), codeBg: over(seeds.codeBg, over(seeds.sheet, canvas)) };
}

/** 语义色 seed 里会被锁定处理 (不采用, 由宿主标准色顶上) 的那些: 色相离标准太远, 或对 sheet 对比度不到 CONTRAST_UI。 */
export function lockedSemantic(seeds: ThemeSeeds, mode: ThemeMode): ThemeSeed[] {
  const sheet = solidSurfaces(seeds, mode).sheet;
  return THEME_SEMANTIC_SEEDS.filter((k) => {
    const c = toOklch(seeds[k]);
    return hueGap(c.h, SEMANTIC_HUE[k]) > SEMANTIC_HUE_TOLERANCE || contrast(over(seeds[k], sheet), sheet) < CONTRAST_UI;
  });
}

export type ContrastPair = { fg: string; bg: string; ratio: number; min: number; ok: boolean };
export type ContrastReport = { pairs: ContrastPair[]; fails: number };
type ModeColors = { seeds: ThemeSeeds; overrides?: Partial<Record<string, string>>; wallpaper?: { overlay?: string } | null };

/** 一个模式的对比度 (调研 5.9): text 在 canvas / sidebar / sheet / card / selected 上, textMuted 在 sheet / card 上 ≥ 4.5, accent 对 sheet ≥ 3, accentText 对 accent ≥ 4.5; 半透明面先叠好再算。 */
export function modeContrast(m: ModeColors, mode: ThemeMode): ContrastReport {
  const s = solidSurfaces(m.seeds, mode, m.wallpaper?.overlay);
  const bgs: [string, string][] = [["canvas", s.canvas], ["sidebar", s.sidebar], ["sheet", s.sheet], ["card", s.card]];
  const sel = m.overrides?.selected;
  if (sel) bgs.push(["selected", over(sel, s.sheet)]);
  const pairs: ContrastPair[] = [];
  const add = (fgName: string, fgHex: string, bgName: string, bgHex: string, min: number) => {
    const ratio = Math.round(contrast(over(fgHex, bgHex), bgHex) * 100) / 100;
    pairs.push({ fg: fgName, bg: bgName, ratio, min, ok: ratio >= min });
  };
  for (const [name, hex] of bgs) add("text", m.seeds.text, name, hex, CONTRAST_TEXT);
  add("textMuted", m.seeds.textMuted, "sheet", s.sheet, CONTRAST_TEXT);
  add("textMuted", m.seeds.textMuted, "card", s.card, CONTRAST_TEXT);
  add("accent", m.seeds.accent, "sheet", s.sheet, CONTRAST_UI);
  const accent = over(m.seeds.accent, s.sheet);
  add("accentText", m.seeds.accentText, "accent", accent, CONTRAST_TEXT);
  return { pairs, fails: pairs.filter((p) => !p.ok).length };
}

const onAccentOf = (accent: string) => {
  const [ink, light] = THEME_ON_ACCENT;
  return contrast(accent, ink) >= contrast(accent, light) ? ink : light;
};

// seedsFrom3 的档位: 深色 canvas 暗一档 card 亮一档, 浅色 canvas 暗一档 card 亮半档; 次要文字从 fg 往 bg 混, 在 sheet 或 card 上达不到 4.5 就少混
const STEP = { dark: { canvas: -0.03, card: 0.035, code: -0.015, border: "1F" }, light: { canvas: -0.03, card: 0.02, code: -0.02, border: "1A" } } as const;
const MUTED_MIX = 0.4;
const MUTED_STEP = 0.04;
const LINK_HUE_SHIFT = 30;
const SEMANTIC_L: Record<ThemeMode, number> = { dark: 0.76, light: 0.55 };
const SEMANTIC_C = 0.15;
const DARK_L = 0.6;

/** 背景 L (OKLab) 低于 DARK_L 算深色。 */
export const modeOfBg = (bg: string): ThemeMode => (toOklch(bg).l < DARK_L ? "dark" : "light");

/** 用户只给 背景 / 前景 / 强调色 三色 (#RRGGBB) 时扩成 14 个 seed (方案 2.2); 输入不合法返回 null。 */
export function seedsFrom3(bg: string, fg: string, accent: string): ThemeSeeds | null {
  if (![bg, fg, accent].every((x) => HEX6.test(x))) return null;
  const mode = modeOfBg(bg);
  const st = STEP[mode];
  const base = toOklch(bg);
  const shade = (dl: number) => fromOklch({ ...base, l: base.l + dl });
  const canvas = shade(st.canvas);
  const card = shade(st.card);
  const weak = (c: string) => Math.min(contrast(c, bg), contrast(c, card)) < CONTRAST_TEXT;
  let t = MUTED_MIX;
  let muted = mixOklab(fg, bg, t);
  while (t > 0 && weak(muted)) {
    t = Math.max(0, t - MUTED_STEP);
    muted = mixOklab(fg, bg, t);
  }
  const ac = toOklch(accent);
  const sem = (h: number) => fromOklch({ l: SEMANTIC_L[mode], c: SEMANTIC_C, h });
  const up = (x: string) => x.toUpperCase();
  return {
    canvas,
    sidebar: canvas,
    sheet: up(bg),
    card,
    border: `${up(fg)}${st.border}`,
    text: up(fg),
    textMuted: muted,
    accent: up(accent),
    accentText: onAccentOf(accent),
    link: fromOklch({ ...ac, h: (ac.h + LINK_HUE_SHIFT) % 360 }),
    success: sem(SEMANTIC_HUE.success),
    warning: sem(SEMANTIC_HUE.warning),
    danger: sem(SEMANTIC_HUE.danger),
    codeBg: shade(st.code),
  };
}
