import {
  PATH_PLUGIN_IMPORT,
  PATH_PLUGIN_IMPORTS,
  PATH_PLUGIN_SOURCE,
  PATH_PLUGIN_SOURCES,
  PATH_PLUGIN_SOURCES_REFRESH,
  type MarketSource,
  type MarketSourceList,
  type PluginImportInput,
  type PluginImportResult,
} from "@hx-aioa/protocol";
import { api, fill } from "./auth";

// 市场源与导入单个插件 (#167, #118): 只有管理员能调
const JSON_HEAD = { "content-type": "application/json" };
const post = <T>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body), headers: JSON_HEAD });

export const listSources = () => api<MarketSourceList>(PATH_PLUGIN_SOURCES).then((r) => r.sources);
export const addSource = (link: string) => post<MarketSource>(PATH_PLUGIN_SOURCES, { link });
export const removeSource = (id: string) => api(fill(PATH_PLUGIN_SOURCE, id), { method: "DELETE" });
export const refreshSources = () => post<MarketSourceList>(PATH_PLUGIN_SOURCES_REFRESH, {});
export const importPlugin = (input: PluginImportInput) => post<PluginImportResult>(PATH_PLUGIN_IMPORTS, input);
export const dropImport = (id: string) => api(fill(PATH_PLUGIN_IMPORT, id), { method: "DELETE" });

/** 导入结果的一句话: 新导入或从哪个版本更新。 */
export const importedText = (r: PluginImportResult) =>
  `${r.previous ? `已把 ${r.plugin.name} 从 ${r.previous} 更新到 ${r.plugin.version}` : `已导入 ${r.plugin.name} ${r.plugin.version}`}, 在插件市场里打开详情放行`;
