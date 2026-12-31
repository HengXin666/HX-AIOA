// 截图入口的假 /plugin-contrib/themes (只在 vite dev 由 harness 用, 生产包里剔除): 地址带 &themes 时, 官方主题插件的主题文件按服务端 servedThemes 的形状给出
import { PATH_PLUGIN_CONTRIB, parseThemeFile, THEMES_POINT, themeRuntimeId, type PluginContribView } from "@hx-aioa/protocol";
import { fill } from "../../core/auth";

const FILES = import.meta.glob<unknown>("../../../../../plugins/*/themes/*.json", { eager: true, import: "default" });
const PLUGIN_OF = /plugins\/([^/]+)\/(themes\/[^/]+\.json)$/;
export const THEMES_PARAM = "themes";

function items(): PluginContribView["items"] {
  return Object.entries(FILES).flatMap(([path, raw]) => {
    const m = PLUGIN_OF.exec(path);
    const r = parseThemeFile(raw);
    if (!m || "error" in r) return [];
    const [, plugin, file] = m as unknown as [string, string, string];
    return [{ id: `${plugin}.${r.theme.id}`, file, plugin, runtimeId: themeRuntimeId(plugin, r.theme.id), theme: r.theme, assets: { previews: {}, wallpapers: {}, missing: [] }, ignored: r.ignored }];
  });
}

/** 地址带 &themes 且请求的是主题扩展点时给假数据, 否则 undefined (交回 harness 自己的路由)。 */
export function themesRoute(path: string): PluginContribView | undefined {
  if (!new URLSearchParams(location.search).has(THEMES_PARAM) || path !== fill(PATH_PLUGIN_CONTRIB, THEMES_POINT)) return undefined;
  return { point: THEMES_POINT, card: "multiple", items: items() };
}
