// 市场主题分类与一键套用 (W3) 自测: 主题筛选, 入口路径, 主题卡, 启用即套用与撤销; node --import tsx client/web/src/ui/me/plugins/theme-market.check.ts (不进应用包)
import type { ThemeShown } from "@hx-aioa/protocol";
import type { PluginItem } from "../../../core/plugins";
import { EMPTY_FILTER, filterPlugins } from "./filter";
import { THEMES_HREF, applyOnEnable, isThemePlugin, marketArg, previewLook, themeCard, undoText } from "./theme-market";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const eq = (a: unknown, b: unknown, what: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

const seeds = (canvas: string) => ({ canvas, sidebar: canvas, sheet: canvas, card: canvas, text: "#EEEEEE", textMuted: "#999999", accent: "#88C0D0", border: "#333333" }) as never;
const shown = (id: string, x: Partial<ThemeShown> = {}): ThemeShown => ({ id, name: id.split("--")[1] ?? id, modes: ["dark"], seeds: { dark: seeds("#2E3440") }, material: "solid", parts: ["colors"], contrastFails: 0, ...x }) as ThemeShown;
const item = (id: string, x: Partial<PluginItem> = {}): PluginItem => ({ id, name: id, summary: "", version: "1.0.0", facets: { platforms: ["web"], agent: false, server: false, external: [] }, ...x }) as PluginItem;

const NORD = shown("t.nord--nord", { name: "Nord", modes: ["dark", "light"], seeds: { dark: seeds("#2E3440"), light: seeds("#ECEFF4") } });
const MONO = shown("t.mono--mono", { name: "Monokai", material: "glass" });
const ITEMS = [item("t.nord", { themes: [NORD, shown("t.nord--frost")] }), item("t.mono", { themes: [MONO] }), item("a.todo"), item("a.empty", { themes: [] })];

// 主题筛选: 只留带主题的插件, 与搜索词叠加
ok(isThemePlugin(ITEMS[0]!) && !isThemePlugin(ITEMS[2]!) && !isThemePlugin(ITEMS[3]!), "带主题才算主题插件");
eq(filterPlugins(ITEMS, { ...EMPTY_FILTER, theme: true }).map((p) => p.id), ["t.nord", "t.mono"], "主题筛选");
eq(filterPlugins(ITEMS, { ...EMPTY_FILTER, theme: true, q: "mono" }).map((p) => p.id), ["t.mono"], "主题筛选加搜索");
eq(filterPlugins(ITEMS, EMPTY_FILTER).length, 4, "默认不筛");

// 入口: 外观页的链接打开主题筛选, 其余是插件 id
eq(THEMES_HREF, "#/me/plugins/_themes", "入口路径");
eq(marketArg("_themes"), { open: null, themes: true }, "主题入口");
eq(marketArg("hengxin666.todo"), { open: "hengxin666.todo", themes: false }, "打开插件");
eq(marketArg(undefined), { open: null, themes: false }, "无参数");

// 主题卡: 当前明暗那一面, 没有浅色画深色并标 仅深色, 多套标 +n, 玻璃画成壁纸
const nl = themeCard(ITEMS[0]!.themes, "light")!;
eq([nl.id, nl.seeds.canvas, nl.darkOnly, nl.more, nl.look], ["t.nord--nord", "#ECEFF4", false, 1, "inset"], "Nord 浅色卡");
const ml = themeCard(ITEMS[1]!.themes, "light")!;
eq([ml.seeds.canvas, ml.darkOnly, ml.more, ml.look], ["#2E3440", true, 0, "wallpaper"], "仅深色回到深色面");
eq(themeCard(undefined, "dark"), null, "没主题没有卡");
eq([previewLook("relief"), previewLook("solid")], ["wallpaper", "inset"], "材质口径与外观页同");

// 启用即套用: 换成第一套主题, 清掉自定义三色与强调色, 撤销写回原样
const cur = { theme: { dark: "x--old", light: "x--old" }, tweak: { contrast: 0.6, colors: { dark: { bg: "#000000", fg: "#FFFFFF", accent: "#FF0000" } } }, accent: "#123456" } as never;
const a = applyOnEnable({ name: "Nord", themes: ITEMS[0]!.themes }, true, false, cur)!;
eq(a.patch.theme, { dark: "t.nord--nord", light: "t.nord--nord" }, "深浅两边都选中");
eq([a.patch.accent, a.patch.tweak], [null, { contrast: 0.6 }], "清掉强调色与三色, 对比度保留");
eq(a.undo, cur, "撤销写回原来的三项");
eq(a.text, "已启用并换上主题 Nord", "提示文字: 同名只说一次");
eq(applyOnEnable({ name: "Nord 主题包", themes: ITEMS[0]!.themes }, true, false, cur)!.text, "已启用 Nord 主题包, 换上主题 Nord", "提示文字: 不同名两个都说");
eq(undoText("Nord"), "已换回原来的主题, Nord 仍启用", "撤销后提示");
const fresh = applyOnEnable({ name: "Nord", themes: ITEMS[0]!.themes }, true, false, { theme: null, tweak: null, accent: null })!;
eq([fresh.undo.theme, fresh.patch.tweak], [null, null], "原来是内置: 撤销回内置");

// 不套用: 停用, 原本就开着 (含撤销停用时的重新启用), 不是主题插件, 已经选着它
eq(applyOnEnable({ name: "Nord", themes: ITEMS[0]!.themes }, false, true, cur), null, "停用不动外观");
eq(applyOnEnable({ name: "Nord", themes: ITEMS[0]!.themes }, true, true, cur), null, "原本开着不动外观");
eq(applyOnEnable({ name: "Todo" }, true, false, cur), null, "非主题插件不动外观");
eq(applyOnEnable({ name: "Nord", themes: ITEMS[0]!.themes }, true, false, { theme: { dark: "t.nord--nord", light: "t.nord--nord" }, tweak: null, accent: null }), null, "已选着不再套");

console.log(`theme-market.check: ${n} 项通过`);
