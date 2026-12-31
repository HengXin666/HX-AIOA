import { THEMES_POINT, WALL_MAX_BYTES, parseThemeFile, resolveThemeAssets, themeAssetPaths, themeModes, themePreview, themeRuntimeId, type HxTheme, type ThemeAssets, type ThemeMode, type ThemeParse, type ThemePreview } from "./plugin-theme";
import { SHOT_MAX_BYTES } from "./plugin-show";

// 主题分发 (方案 S1): 建索引时把 contributes.themes 指向的主题文件原样内嵌进 index.json 条目的 themeFiles (文件 -> 原文),
// 服务端列表从它算预览, 放行时随白名单快照存下; 客户端从 /plugin-contrib/themes 拿解析好的主题与资源代理地址, 不再拉主题文件
export type IndexThemes = Record<string, unknown>;
/** 市场列表里一个主题: 预览 (seed 画迷你窗口) 加预览图代理地址。 */
export type ThemeShown = ThemePreview & { previewUrls?: Partial<Record<ThemeMode, string>> };
/** /plugin-contrib/themes 的一项多出的字段: 解析后的主题, 运行时 id, 预览图与壁纸的代理地址, 忽略项。 */
export type ThemeServed = { runtimeId: string; theme: HxTheme; assets: ThemeAssets; ignored: string[] };
export type ThemeFile = { file: string; parse: ThemeParse };

type WithThemes = { contributes?: Partial<Record<string, { file?: unknown }[]>> };
const ERR_NOT_EMBEDDED = "索引里没有内嵌这个主题文件, 跑 pnpm run build:index";

/** 清单声明的主题文件 (按声明顺序, 去重)。 */
export function themeFilesOf(m: WithThemes): string[] {
  return [...new Set((m.contributes?.[THEMES_POINT] ?? []).flatMap((c) => (typeof c.file === "string" ? [c.file] : [])))];
}

/** 按清单逐个解析内嵌的主题文件; 没内嵌的算错, 由调用方决定拦还是跳过。 */
export function indexThemes(m: WithThemes, embedded: IndexThemes | undefined): ThemeFile[] {
  return themeFilesOf(m).map((file) => ({ file, parse: embedded && Object.hasOwn(embedded, file) ? parseThemeFile(embedded[file]) : { error: ERR_NOT_EMBEDDED } }));
}

/** 解析通过的主题。 */
export const okThemes = (list: ThemeFile[]): HxTheme[] => list.flatMap((t) => ("theme" in t.parse ? [t.parse.theme] : []));

/** 这些主题用到的插件资源 (预览图与壁纸), 建索引时并进 assets 算 sha256。 */
export const themesAssetPaths = (themes: HxTheme[]): string[] => [...new Set(themes.flatMap(themeAssetPaths))];

/** 资源代理拉这个文件时的上限: 主题壁纸按壁纸档, 其余 (图标, 截图, 预览图) 按截图档。 */
export function assetMaxBytes(themes: HxTheme[], path: string): number {
  const wall = themes.some((t) => themeModes(t).some((m) => t[m]!.wallpaper?.src === path));
  return wall ? WALL_MAX_BYTES : SHOT_MAX_BYTES;
}

type Plugin = { id: string; version: string; assets: Record<string, string> };

/** 市场卡片用的主题列表: 每个主题的预览加预览图代理地址 (只给登记了 sha256 的)。 */
export function shownThemes(p: Plugin, themes: HxTheme[]): ThemeShown[] {
  return themes.map((t) => {
    const urls = resolveThemeAssets(t, p).previews;
    return { ...themePreview(p.id, t), ...(Object.keys(urls).length ? { previewUrls: urls } : {}) };
  });
}

/** 启用后下发的一个主题。 */
export function servedTheme(p: Plugin, t: HxTheme, ignored: string[]): ThemeServed {
  return { runtimeId: themeRuntimeId(p.id, t.id), theme: t, assets: resolveThemeAssets(t, p), ignored };
}
