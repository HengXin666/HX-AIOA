// 主题落到根元素 (#230, 方案 v5 W1): 切点 ui.theme.resolve 合成, ui.theme.apply 变成 seed 输入变量与属性; ThemeHost 写, index.html 首屏读缓存
import { applyTheme, composeTheme, resolveTheme, THEME_MODES, UI_THEME_APPLY, UI_THEME_RESOLVE, type HxTheme, type ThemeA11y, type ThemeApplied, type ThemeMode, type ThemeServed } from "@hx-aioa/protocol";
import type { Appearance } from "./appearance-model";
import { APPEARANCE } from "./theme.gen";
import { fontAttrs, LOOK_ATTR, shellLookOf, shellLookVars } from "./theme-look";

/** 已启用的主题: 运行时 id -> 服务端解析过的主题。 */
export type ThemeCatalog = Readonly<Record<string, HxTheme>>;
/** 首屏缓存: 两种模式各一份, index.html 按明暗挑一份先写上。 */
export type ThemeCache = Record<ThemeMode, ThemeApplied>;
export type ThemeRootIn = { mode: ThemeMode; catalog: ThemeCatalog; user: Appearance; a11y?: ThemeA11y };

// 两个切点在端上的 core: 实现; 插件的声明式皮 (设计第 5 节 P4) 落地前只有这一层
export const THEME_POINTS = { [UI_THEME_RESOLVE]: resolveTheme, [UI_THEME_APPLY]: applyTheme } as const;
const NO_BASE = { light: {}, dark: {} };

/** /plugin-contrib/themes 的项 (服务端已用 parseThemeFile 解析, 见 ThemeServed) -> 主题目录; 缺运行时 id 或主题的项不收。 */
export function catalogOf(items: readonly object[]): ThemeCatalog {
  const out: Record<string, HxTheme> = {};
  for (const it of items as Partial<ThemeServed>[]) if (typeof it.runtimeId === "string" && it.theme && typeof it.theme === "object") out[it.runtimeId] = it.theme;
  return out;
}

/** 根元素要写的 seed 输入变量与属性; 外观里的强调色盖 seed 的 accent (字色同安卓 contrastOn), 圆角与紧凑照旧; 三档材质 (HX-UI SHELL_LOOKS) 与字体跟着合成结果走。 */
export function themeRoot({ mode, catalog, user, a11y }: ThemeRootIn): ThemeApplied {
  const r = THEME_POINTS[UI_THEME_RESOLVE]({ mode, catalog, pick: user.theme ?? undefined, tweak: user.tweak ?? undefined, a11y });
  if (user.accent) {
    const on = composeTheme({ dark: mode === "dark", base: NO_BASE, accent: user.accent }).onAccent;
    r.seeds = { ...r.seeds, accent: user.accent, ...(on ? { accentText: on } : {}) };
  }
  const { vars, attrs } = THEME_POINTS[UI_THEME_APPLY](r);
  const look = shellLookOf(r);
  const out = { ...vars, ...shellLookVars(look) };
  if (user.radius !== null) out["--radius"] = `${user.radius}px`;
  if (user.compact) out["--spacing"] = APPEARANCE.compactSpacing;
  return { vars: out, attrs: { ...attrs, [LOOK_ATTR]: look, ...fontAttrs(r.fonts) } };
}

export const themeCacheOf = (i: Omit<ThemeRootIn, "mode">): ThemeCache => Object.fromEntries(THEME_MODES.map((mode) => [mode, themeRoot({ ...i, mode })])) as ThemeCache;
