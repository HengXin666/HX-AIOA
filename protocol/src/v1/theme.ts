// 主题令牌 (#230): 语义令牌表由 design/theme.json 生成到 theme.gen.ts, 这里是主题插件契约 1.0 的旧名与两端共用的合成顺序
import { THEME_LEGACY, THEME_ON_ACCENT, type ThemeToken } from "./theme.gen";

export { THEME_SEMANTIC, THEME_LEGACY, THEME_ON_ACCENT, type ThemeToken } from "./theme.gen";

// 主题插件能覆盖的颜色令牌 (契约 1.0), 每个旧名经 THEME_LEGACY 落到语义令牌
export const THEME_TOKENS = ["background", "surface", "surfaceAlt", "border", "text", "textSecondary", "accent", "onAccent", "success", "warning", "danger"] as const;
export type ThemeLegacyToken = (typeof THEME_TOKENS)[number];
// 品牌锁定 (#214): 语义色全局同义 (成功, 警告, 危险), 主题插件不能改; 只换中性色与强调色
export const THEME_LOCKED: readonly string[] = ["success", "warning", "danger"];

export type ThemeColors = Partial<Record<ThemeToken, string>>;
export type ThemePalette = Partial<Record<string, string>>;

/** 合成的输入: 基底是 HX-UI 皮肤 + AIOA 覆盖 (端内生成物), 主题插件 core.theme.base 用契约 1.0 的名字, 用户只给明暗与强调色。 */
export interface ThemeLayers {
  dark: boolean;
  base: { light: ThemeColors; dark: ThemeColors };
  plugin?: { light?: ThemePalette; dark?: ThemePalette };
  accent?: string;
}

/** 主题插件的旧名展开成语义令牌, 认不出的名字丢掉。 */
export function legacyTokens(p: ThemePalette): ThemeColors {
  const out: ThemeColors = {};
  for (const [name, c] of Object.entries(p)) for (const t of THEME_LEGACY[name as ThemeLegacyToken] ?? []) if (c) out[t] = c;
  return out;
}

/** 合成顺序 (#230, 两端同): 基底 -> 主题插件 -> 用户强调色; 一层只给了强调色没给字色时, 字取对比度更高的那个。 */
export function composeTheme(l: ThemeLayers): ThemeColors {
  const mode = l.dark ? "dark" : "light";
  const out: ThemeColors = { ...l.base[mode] };
  const layer = (o: ThemeColors) => {
    Object.assign(out, o);
    if (o.accent && !o.onAccent) out.onAccent = onAccentOf(o.accent);
  };
  layer(legacyTokens(l.plugin?.[mode] ?? {}));
  if (l.accent) layer({ accent: l.accent });
  return out;
}

function luminance(hex: string): number {
  const ch = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

function onAccentOf(accent: string): string {
  const [ink, light] = THEME_ON_ACCENT;
  return contrast(accent, ink) >= contrast(accent, light) ? ink : light;
}
