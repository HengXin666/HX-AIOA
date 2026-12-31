// 外观页 (方案 v5 W2) 的纯逻辑: 主题预设, 自定义三色与可读性, 三档材质, 字体字号; 全部落到外观的 tweak, 经切点 ui.theme.resolve 生效
import { DEFAULT_MATERIAL, HX_THEME_VERSION, isHexColor, resolveTheme, SEED_DEFAULT_CONTRAST, THEME_FONTS_CODE, THEME_FONTS_UI, THEME_MODES, THEME_SEED_DEFAULT, themeContrast, themePreview, type ContrastReport, type HxTheme, type ResolvedTheme, type ThemeColors3, type ThemeFonts, type ThemeMaterial, type ThemeMode, type ThemeNumToken, type ThemeSeeds, type ThemeTweak } from "@hx-aioa/protocol";
import { SHELL_LOOKS, shellLookAttrs, type ShellLook } from "@hx/ui/theme";
import type { Appearance } from "./appearance-model";

export type { ShellLook };
/** 外观页这一整块的切点 id (P4 时包 withPoint), 现在打在页面根的 data-point 上。 */
export const UI_SETTINGS_APPEARANCE = "ui.settings.appearance";
/** 内置主题 (core: 默认主题) 在预设里的 id。 */
export const BUILTIN_THEME = "core:default";
export const BUILTIN_THEME_NAME = "内置";

// 三档材质: 平面 / 嵌板 (默认) / 壁纸, 名字与数值取 HX-UI SHELL_LOOKS
export const SHELL_LOOK_IDS = ["flat", "inset", "wallpaper"] as const satisfies readonly ShellLook[];
export const SHELL_LOOK_DEFAULT: ShellLook = "inset";
export const SHELL_LOOK_TEXT: Record<ShellLook, { name: string; desc: string }> = {
  flat: { name: SHELL_LOOKS.flat.label, desc: "与侧栏同一平面, 只靠间距分隔" },
  inset: { name: SHELL_LOOKS.inset.label, desc: "内嵌圆角面板, 高一阶带细边" },
  wallpaper: { name: SHELL_LOOKS.wallpaper.label, desc: "抽象壁纸, 面板半透明" },
};
const SHEET_GAP: ThemeNumToken = "sheetGap";
const WALL_MATERIALS: readonly ThemeMaterial[] = ["glass", "relief"];

// 字体: 界面四种 (中文都回落到思源黑体), 代码两种; 只选内置字族, 不下载字体
export const FONT_UI_TEXT: Record<(typeof THEME_FONTS_UI)[number], string> = { inter: "Inter", noto: "思源黑体", system: "系统", mono: "等宽" };
export const FONT_CODE_TEXT: Record<(typeof THEME_FONTS_CODE)[number], string> = { mono: "等宽", system: "系统" };
export const FONT_UI_DEFAULT = "inter";
export const FONT_CODE_DEFAULT = "mono";
export const FONT_UI_ATTR = "data-font-ui";
export const FONT_CODE_ATTR = "data-font-code";
export const LOOK_ATTR = "data-hx-look";
// 外观页给的字号档 (px), 默认 14
export const LOOK_SIZES = [12, 13, 14] as const;
export type LookSize = (typeof LOOK_SIZES)[number];
export const CONTRAST_STEPS = 100;

/** 合成结果是哪一档材质: glass / relief 是壁纸, 平面材质且缝为 0 是平面, 其余算嵌板。 */
export function shellLookOf(r: Pick<ResolvedTheme, "material" | "tokens">): ShellLook {
  if (WALL_MATERIALS.includes(r.material)) return "wallpaper";
  if (r.material === DEFAULT_MATERIAL && r.tokens[SHEET_GAP] === 0) return "flat";
  return "inset";
}

/** 根元素上这一档要多写的变量 (只有平面有: 缝, 圆角, 边, 面底); 字号由 ui.theme.apply 写。 */
export const shellLookVars = (look: ShellLook): Record<string, string> => shellLookAttrs(look).style;

/** 根元素上的字体属性, index.css 按它换字体栈; 总写, 换回默认时才能覆盖上一次。 */
export const fontAttrs = (f: ThemeFonts): Record<string, string> => ({ [FONT_UI_ATTR]: f.ui ?? FONT_UI_DEFAULT, [FONT_CODE_ATTR]: f.code ?? FONT_CODE_DEFAULT });

/** 改用户层: patch 里 undefined 的键删掉; 改完是空的返回 null (不存)。 */
export function patchTweak(tw: ThemeTweak | null, patch: Partial<ThemeTweak>): ThemeTweak | null {
  const next: Record<string, unknown> = { ...(tw ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  return Object.keys(next).length ? (next as ThemeTweak) : null;
}

/** 选一档材质写进用户层: 平面 = flat + 缝 0, 嵌板 = flat, 壁纸 = glass + 壁纸开。 */
export function tweakWithLook(tw: ThemeTweak | null, look: ShellLook): ThemeTweak | null {
  const { [SHEET_GAP]: _gap, ...rest } = tw?.tokens ?? {};
  const tokens = look === "flat" ? { ...rest, [SHEET_GAP]: 0 } : rest;
  return patchTweak(tw, { material: SHELL_LOOKS[look].material, tokens: Object.keys(tokens).length ? tokens : undefined, wallpaper: look === "wallpaper" ? true : undefined });
}

/** 某个模式的三色: 用户改过就用改过的, 否则取合成结果的 背景 (sheet) / 前景 (text) / 强调色。 */
export function colorsOf(r: Pick<ResolvedTheme, "seeds" | "mode">, tw: ThemeTweak | null): ThemeColors3 {
  const own = tw?.colors?.[r.mode];
  if (own) return own;
  const six = (c: string) => c.slice(0, 7).toUpperCase();
  return { bg: six(r.seeds.sheet), fg: six(r.seeds.text), accent: six(r.seeds.accent) };
}

/** 写某个模式的三色; colors 为 null 是恢复主题自己的颜色。 */
export function tweakWithColors(tw: ThemeTweak | null, mode: ThemeMode, colors: ThemeColors3 | null): ThemeTweak | null {
  const all = { ...(tw?.colors ?? {}) };
  if (colors) all[mode] = colors;
  else delete all[mode];
  return patchTweak(tw, { colors: Object.keys(all).length ? all : undefined });
}

/** 三色是否都是 #RRGGBB。 */
export const colorsOk = (c: ThemeColors3): boolean => [c.bg, c.fg, c.accent].every((x) => isHexColor(x) && x.length === 7);

/** 把一组 seed 当成一个只有这个模式的主题, 交给 themeContrast 算可读性 (与主题市场同一把尺子)。 */
export function readability(seeds: ThemeSeeds, mode: ThemeMode): ContrastReport {
  const m = { seeds, overrides: {}, syntax: {}, wallpaper: null, locked: [] };
  const t = { hxTheme: HX_THEME_VERSION, id: "custom", name: "自定义", previews: {}, material: DEFAULT_MATERIAL, tokens: {}, dark: m, ...(mode === "light" ? { light: m } : {}) } as HxTheme;
  return themeContrast(t, mode) ?? { pairs: [], fails: 0 };
}

// 对比度检查里的名字 (前景 / 背景两头)
export const CONTRAST_NAME: Record<string, string> = { text: "正文", textMuted: "次要文字", accent: "强调色", accentText: "强调色上的字", canvas: "外壳", sidebar: "侧栏", sheet: "背景", card: "卡片", selected: "选中" };

/** 外观页的一个预设: 内置默认 + 已启用主题插件给的, 每个模式一组 seed 画迷你窗口。 */
export type ThemePreset = { id: string; name: string; author?: string; modes: ThemeMode[]; seeds: Partial<Record<ThemeMode, ThemeSeeds>>; material: ThemeMaterial; fails: number };
export function presetsOf(catalog: Readonly<Record<string, HxTheme>>): ThemePreset[] {
  const builtin: ThemePreset = { id: BUILTIN_THEME, name: BUILTIN_THEME_NAME, modes: [...THEME_MODES], seeds: THEME_SEED_DEFAULT, material: DEFAULT_MATERIAL, fails: 0 };
  const own = Object.entries(catalog).map(([id, t]) => {
    const p = themePreview("", t);
    return { id, name: t.name, author: t.author, modes: p.modes, seeds: p.seeds, material: p.material, fails: p.contrastFails };
  });
  return [builtin, ...own.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))];
}

/** 外观里存的选择 -> 预设 id (选中的主题停用了算内置)。 */
export function pickedPreset(a: Appearance, mode: ThemeMode, catalog: Readonly<Record<string, HxTheme>>): string {
  const id = a.theme?.[mode];
  return id && catalog[id] ? id : BUILTIN_THEME;
}

/** 选一个预设: 深浅两边都换成它 (主题没有的模式由 resolve 回到默认); 内置是清掉选择。 */
export const themeWithPreset = (id: string): Appearance["theme"] => (id === BUILTIN_THEME ? null : { dark: id, light: id });

/** 外观页用的合成结果: 与 ThemeHost 同一个切点 core: 实现, 不带无障碍层 (看的是用户自己的选择)。 */
export function resolvedFor(a: Appearance, mode: ThemeMode, catalog: Readonly<Record<string, HxTheme>>): ResolvedTheme {
  return resolveTheme({ mode, catalog, pick: a.theme ?? undefined, tweak: a.tweak ?? undefined });
}

/** 对比度 0..1 与滑块 0..100 互换; 没调过是默认值。 */
export const contrastOf = (tw: ThemeTweak | null): number => Math.round((tw?.contrast ?? SEED_DEFAULT_CONTRAST) * CONTRAST_STEPS);
