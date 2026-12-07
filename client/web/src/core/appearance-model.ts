import { THEME_LEGACY, type ThemeLegacyToken, type ThemeToken } from "@hx-aioa/protocol";
import { APPEARANCE, THEME_VARS } from "./theme.gen";

/** 用户外观 (#230), 字段与安卓 AppearancePrefs 同名, 只存相对默认的覆盖: null / false = 用皮肤自己的。 */
export type Appearance = { accent: string | null; radius: number | null; compact: boolean };
export const APPEARANCE_DEFAULT: Appearance = { accent: null, radius: null, compact: false };
/** 主题插件 (core.theme.base) 一种明暗下的颜色: 契约 1.0 令牌名 -> 颜色。 */
export type ThemePalette = Partial<Record<string, string>>;
export type ThemePlugin = { light?: ThemePalette; dark?: ThemePalette };

const HEX = /^#[0-9a-fA-F]{6}$/;
const RADIUS: readonly number[] = APPEARANCE.radius;

/** 本机存的外观来自 localStorage, 认不出的字段按默认。 */
export function parseAppearance(raw: unknown): Appearance {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    accent: typeof o.accent === "string" && HEX.test(o.accent) ? o.accent : null,
    radius: typeof o.radius === "number" && RADIUS.includes(o.radius) ? o.radius : null,
    compact: o.compact === true,
  };
}

function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = ch.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** 强调色上的字: 近黑与白里对比度更高的那个, 同安卓 contrastOn。 */
export function onAccentOf(accent: string): string {
  const [ink, white] = APPEARANCE.onAccent;
  return contrast(accent, ink) >= contrast(accent, white) ? ink : white;
}

/**
 * #230 合成顺序: HX-UI 皮肤 -> AIOA 覆盖 (这两层在 theme.gen.css) -> 主题插件 -> 用户。
 * 返回写在根元素上的变量, 后一层盖前一层; 全是默认时为空, 画面与不装主题插件一致。
 */
export function themeVars(plugin: ThemePalette | undefined, user: Appearance): Map<string, string> {
  const out = new Map<string, string>();
  const put = (sem: ThemeToken, value: string) => THEME_VARS[sem].forEach((v) => out.set(v, value));
  for (const [token, color] of Object.entries(plugin ?? {})) {
    if (color) for (const sem of THEME_LEGACY[token as ThemeLegacyToken] ?? []) put(sem, color);
  }
  if (user.accent) {
    put("accent", user.accent);
    put("onAccent", onAccentOf(user.accent));
  }
  if (user.radius !== null) out.set("--radius", `${user.radius}px`);
  if (user.compact) out.set("--spacing", APPEARANCE.compactSpacing);
  return out;
}
