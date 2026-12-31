import { assetMaxBytes, indexThemes, okThemes, servedTheme, shownThemes, themeFilesOf, themesAssetPaths, type IndexThemes, type PluginEntry, type ThemeFile, type ThemeServed } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import type { AllowRow } from "./allow-store";
import type { Located } from "./market";

// 主题插件分发 (方案 S1): 主题文件随索引内嵌 (tools/build-index.ts); 市场列表从内嵌原文算预览, 放行时随白名单那一行存快照,
// /plugin-contrib/themes 给解析后的主题与资源代理地址。解析只在内存 (按对象记住), 不加请求, 不另写库
type Manifestish = Parameters<typeof themeFilesOf>[0];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const memo = new WeakMap<object, ThemeFile[]>();

/** 解析结果按 "条目 / 白名单行" 对象记住: 索引或快照换了就是新对象, 自然重算。 */
function parsed(key: object, m: unknown, files: IndexThemes | undefined): ThemeFile[] {
  let hit = memo.get(key);
  if (!hit) memo.set(key, (hit = isObj(m) ? indexThemes(m as Manifestish, files) : []));
  return hit;
}

const entryThemes = (l: Located): ThemeFile[] => parsed(l.entry, l.entry.manifest, l.entry.themeFiles);
const rowThemes = (row: AllowRow): ThemeFile[] => parsed(row, row.manifest, row.themeFiles);
const plugin = (id: string, version: string, assets: Record<string, string> | undefined) => ({ id, version, assets: assets ?? {} });

/** 市场列表条目的主题预览 (只有内嵌了且解析通过的); 第三方源的内嵌原文也在这里再校验一次。 */
export function listedThemes(l: Located): Pick<PluginEntry, "themes"> {
  const themes = okThemes(entryThemes(l));
  return themes.length ? { themes: shownThemes(plugin(l.entry.id, l.entry.version, l.entry.assets), themes) } : {};
}

/**
 * 放行时的主题快照: 先用索引内嵌的原文 (同一版本), 没内嵌的才按文件读一次 (只有没重建索引的第三方源会走到);
 * 任一主题文件解析不过就不放行。资源 sha256 取自索引, 资源代理按快照核对, 市场换了版本已装的图照样拿得到。
 */
export async function themeSnapshot(core: Core, id: string, m: Manifestish & { version: string }, official: boolean): Promise<Pick<AllowRow, "themeFiles" | "themeAssets">> {
  const files = themeFilesOf(m);
  if (!files.length) return {};
  const l = await core.market.located(id).catch(() => null);
  const same = l?.entry.version === m.version ? l.entry : undefined;
  const raw: IndexThemes = {};
  for (const f of files) {
    if (same?.themeFiles && Object.hasOwn(same.themeFiles, f)) raw[f] = same.themeFiles[f];
    else raw[f] = await core.market.file(id, f, official).then((t) => JSON.parse(t) as unknown, () => null);
  }
  const list = indexThemes(m, raw);
  const bad = list.find((t) => "error" in t.parse);
  if (bad && "error" in bad.parse) throw new ApiFail(400, CODE_BAD_REQUEST, `${id} 的主题文件 ${bad.file} 有误: ${bad.parse.error}`);
  const assets = Object.fromEntries(themesAssetPaths(okThemes(list)).flatMap((p) => (same?.assets?.[p] ? [[p, same.assets[p]]] : [])));
  return { themeFiles: raw, ...(Object.keys(assets).length ? { themeAssets: assets } : {}) };
}

/** /plugin-contrib/themes 的每一项补上解析后的主题; 快照里没有或解析不过的不给 (客户端只认能画的)。 */
export function servedThemes<T extends { plugin: string; file?: string }>(core: Core, items: T[]): (T & ThemeServed)[] {
  return items.flatMap((it) => {
    const row = core.kernel.get(it.plugin);
    const hit = row ? rowThemes(row).find((t) => t.file === it.file) : undefined;
    if (!row || !hit || !("theme" in hit.parse)) return [];
    return [{ ...it, ...servedTheme(plugin(row.meta.id, row.meta.version, row.themeAssets), hit.parse.theme, hit.parse.ignored) }];
  });
}

/** 已装版本的主题资源: 版本与 sha256 都对得上快照。 */
export function installedAsset(core: Core, id: string, version: string, path: string, sha: string): boolean {
  const row = core.kernel.get(id);
  return !!row && row.meta.version === version && row.themeAssets?.[path] === sha;
}

/** 资源代理的拉取上限: 主题壁纸按壁纸档, 其余按截图档。 */
export function assetCap(core: Core, l: Located, path: string): number {
  const row = core.kernel.get(l.entry.id);
  return assetMaxBytes([...okThemes(entryThemes(l)), ...(row ? okThemes(rowThemes(row)) : [])], path);
}
