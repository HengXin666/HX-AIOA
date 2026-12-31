import type { ThemeMaterial, ThemeMode, ThemeSeeds, ThemeShown } from "@hx-aioa/protocol";
import type { Appearance } from "../../../core/appearance-model";
import { themeWithPreset, tweakWithColors, type ShellLook } from "../../../core/theme-look";

// 市场主题分类与一键套用 (W3, 切点 ui.theme.resolve 的用户层入参 pick / tweak): 纯函数, 自测 theme-market.check.ts
// 入参: 市场列表里的主题预览 (S1 的 themes, 不另发请求), 当前外观; 结果: 主题卡的样子, 启用后要写进外观的选择与撤销时写回的旧值
// core: 实现就是本文件; 套用只改外观里的 theme (与外观页点预设同一写法), 插件的皮 (P4) 可在 ui.theme.resolve 上再改

/** 进插件页就打开主题筛选的路径段: #/me/plugins/_themes (插件 id 带命名空间点号, 不会以下划线开头) */
export const THEMES_ARG = "_themes";
export const THEMES_HREF = `#/me/plugins/${THEMES_ARG}`;
export const THEME_FILTER_TEXT = "主题";
export const ALL_FILTER_TEXT = "全部";
export const DARK_ONLY_TEXT = "仅深色";

/** 带主题的插件 (清单 contributes.themes 解析通过的, 服务端已算好预览) */
export const isThemePlugin = (p: { themes?: readonly unknown[] }): boolean => Boolean(p.themes?.length);

/** 路径第二段: 主题筛选入口, 或要打开的插件 id */
export function marketArg(arg: string | undefined): { open: string | null; themes: boolean } {
  if (arg === THEMES_ARG) return { open: null, themes: true };
  return { open: arg || null, themes: false };
}

/** 迷你窗口的材质: 玻璃与浮雕画成壁纸, 其余嵌板 (外观页预设卡同一口径) */
export const previewLook = (m: ThemeMaterial): ShellLook => (m === "glass" || m === "relief" ? "wallpaper" : "inset");

export type ThemeCardFace = { id: string; name: string; seeds: ThemeSeeds; look: ShellLook; darkOnly: boolean; more: number; fails: number };
/** 主题卡: 画插件的第一套主题, 优先当前明暗那一面, 没有就画深色 (主题插件深色必有); 多套主题标 +n */
export function themeCard(themes: readonly ThemeShown[] | undefined, mode: ThemeMode): ThemeCardFace | null {
  const t = themes?.[0];
  const seeds = t && (t.seeds[mode] ?? t.seeds.dark ?? Object.values(t.seeds)[0]);
  if (!t || !seeds) return null;
  return { id: t.id, name: t.name, seeds, look: previewLook(t.material), darkOnly: !t.modes.includes("light"), more: themes!.length - 1, fails: t.contrastFails };
}

type Look = Pick<Appearance, "theme" | "tweak" | "accent">;
export type ThemeApply = { patch: Look; undo: Look; text: string };

/**
 * 刚启用一个主题插件: 外观选中它的第一套主题 (深浅两边, 与外观页点预设同: 清掉自定义三色与强调色), 撤销写回原来的三项;
 * 只在用户这次拨开时套用 (on 且之前没开), 停用, 原本就开着的, 撤销停用时的重新启用都不动外观; 已经选着它也不动
 */
export function applyOnEnable(p: { name: string; themes?: readonly ThemeShown[] }, on: boolean, wasOn: boolean, cur: Look): ThemeApply | null {
  const t = p.themes?.[0];
  if (!on || wasOn || !t) return null;
  const theme = themeWithPreset(t.id);
  if (cur.theme?.dark === t.id && cur.theme?.light === t.id) return null;
  const tweak = tweakWithColors(tweakWithColors(cur.tweak, "dark", null), "light", null);
  return { patch: { theme, tweak, accent: null }, undo: { theme: cur.theme, tweak: cur.tweak, accent: cur.accent }, text: applyText(p.name, t.name) };
}

/** 套用后的提示: 插件名与主题名一样时只说一次 */
export const applyText = (plugin: string, theme: string): string => (plugin === theme ? `已启用并换上主题 ${theme}` : `已启用 ${plugin}, 换上主题 ${theme}`);

/** 撤销后的提示 */
export const undoText = (name: string): string => `已换回原来的主题, ${name} 仍启用`;
