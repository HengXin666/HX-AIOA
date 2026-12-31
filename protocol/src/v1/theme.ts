// 主题令牌 (#230): 语义令牌表由 design/theme.json 生成到 theme.gen.ts, 这里是主题插件契约 (1.1, #499) 与两端共用的合成顺序
import { THEME_LEGACY, THEME_LOCKED, THEME_ON_ACCENT, THEME_SEMANTIC, type ThemeLegacyToken, type ThemeToken } from "./theme.gen";

export { THEME_SEMANTIC, THEME_LEGACY, THEME_LOCKED, THEME_ON_ACCENT, THEME_SERIES, type ThemeLegacyToken, type ThemeToken } from "./theme.gen";

const SEMANTIC: readonly string[] = THEME_SEMANTIC;
const LOCKED: readonly string[] = THEME_LOCKED;
// 契约 1.0 的旧名里不是语义令牌名的 (surface, surfaceAlt, textSecondary): 1.1 照常认, 保留一个版本后废弃
export const THEME_DEPRECATED: readonly string[] = Object.keys(THEME_LEGACY).filter((k) => !SEMANTIC.includes(k));
// 主题插件能写的名字: 语义令牌加 1.0 的旧名, 语义色锁定
export const THEME_TOKENS: readonly string[] = [...SEMANTIC, ...THEME_DEPRECATED].filter((k) => !LOCKED.includes(k));

export type ThemeColors = Partial<Record<ThemeToken, string>>;
export type ThemePalette = Partial<Record<string, string>>;

const HEX_COLOR = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

/** 清单里 core.theme.base 的 light / dark 是否合法: 只写能改的名字, 值是 #RRGGBB 或 #RRGGBBAA。 */
export function isThemePalette(v: unknown): boolean {
  if (v === undefined) return true;
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  return Object.entries(v).every(([k, c]) => THEME_TOKENS.includes(k) && typeof c === "string" && HEX_COLOR.test(c));
}

/** 一份颜色里用到的废弃旧名。 */
export function deprecatedThemeNames(v: unknown): string[] {
  return typeof v === "object" && v !== null ? Object.keys(v).filter((k) => THEME_DEPRECATED.includes(k)) : [];
}

/** 主题插件的颜色展开成语义令牌: 先展开旧名, 再放语义名 (两种都写时语义名为准), 认不出的名字丢掉。 */
export function paletteTokens(p: ThemePalette): ThemeColors {
  const out: ThemeColors = {};
  const named = Object.entries(p).filter((e): e is [string, string] => !!e[1]);
  for (const [name, c] of named) if (!SEMANTIC.includes(name)) for (const t of THEME_LEGACY[name as ThemeLegacyToken] ?? []) out[t] = c;
  for (const [name, c] of named) if (SEMANTIC.includes(name)) out[name as ThemeToken] = c;
  return out;
}

/** 合成的输入: 基底是 HX-UI 皮肤 + AIOA 覆盖 (端内生成物), 主题插件 core.theme.base 用契约 1.1 的名字, 用户只给明暗与强调色。 */
export interface ThemeLayers {
  dark: boolean;
  base: { light: ThemeColors; dark: ThemeColors };
  plugin?: { light?: ThemePalette; dark?: ThemePalette };
  accent?: string;
}

/** 合成顺序 (#230, 两端同): 基底 -> 主题插件 -> 用户强调色; 一层只给了强调色没给字色时, 字取对比度更高的那个。 */
export function composeTheme(l: ThemeLayers): ThemeColors {
  const mode = l.dark ? "dark" : "light";
  const out: ThemeColors = { ...l.base[mode] };
  const layer = (o: ThemeColors) => {
    Object.assign(out, o);
    if (o.accent && !o.onAccent) out.onAccent = onAccentOf(o.accent);
  };
  layer(paletteTokens(l.plugin?.[mode] ?? {}));
  if (l.accent) layer({ accent: l.accent });
  return out;
}

/** 相对亮度 (WCAG), 只看 #RRGGBB 部分; 主题插件对比度检查 (plugin-theme-color.ts) 也用它。 */
export function luminance(hex: string): number {
  const ch = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
}

/** 两色对比度 (WCAG, 1 到 21)。 */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

function onAccentOf(accent: string): string {
  const [ink, light] = THEME_ON_ACCENT;
  return contrast(accent, ink) >= contrast(accent, light) ? ink : light;
}
