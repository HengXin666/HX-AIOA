// 用户外观的合成 (#230 #497): node --import tsx client/web/src/core/appearance.check.ts (不进应用包)
import { parseThemeFile, SEED_VARS, THEME_ON_ACCENT, THEME_SEED_DEFAULT, THEME_SEEDS, type ThemeServed } from "@hx-aioa/protocol";
import { APPEARANCE_DEFAULT, chatFlowOf, chatInfoLookOf, hostLookOf, chatLookOf, chatLookPick, extLinkPrefsOf, parseAppearance, turnLayoutPref } from "./appearance-model";
import { catalogOf, themeCacheOf, themeRoot } from "./theme-root";
import { APPEARANCE } from "./theme.gen";
import nordRaw from "../../../../plugins/hengxin666.theme-nord/themes/nord.json";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const [ink, white] = THEME_ON_ACCENT;
const NORD = "hengxin666.theme-nord--nord";
const nordFile = parseThemeFile(nordRaw);
if ("error" in nordFile) throw new Error(nordFile.error);
const served = { plugin: "hengxin666.theme-nord", runtimeId: NORD, theme: nordFile.theme, assets: { previews: {}, wallpapers: {}, missing: [] }, ignored: [] } satisfies Partial<ThemeServed> & { plugin: string };
const catalog = catalogOf([served, { plugin: "x", runtimeId: "x--bad" }]);
const seedsOf = (vars: Record<string, string>) => Object.fromEntries(THEME_SEEDS.map((k) => [k, vars[SEED_VARS[k]]]));
const base = themeRoot({ mode: "dark", catalog: {}, user: APPEARANCE_DEFAULT });

ok(same(Object.keys(catalog), [NORD]), "主题目录只收服务端解析好的项");
ok(same(base.attrs, { "data-skin": "seed", "data-material": "flat", "data-hx-mode": "dark", "data-hx-look": "inset", "data-font-ui": "inter", "data-font-code": "mono" }), "默认: seed 皮肤, 平面材质 (嵌板), 深色, Inter + 等宽");
ok(same(seedsOf(base.vars), THEME_SEED_DEFAULT.dark), "默认写 core: 默认主题的 14 个 seed");
ok(base.vars["--hx-contrast"] === "0.5" && base.vars["--hx-font-size"] === "14px", "默认对比度与字号");
ok(!("--radius" in base.vars) && !("--spacing" in base.vars), "没调圆角与紧凑不写");
ok(same(seedsOf(themeRoot({ mode: "light", catalog: {}, user: APPEARANCE_DEFAULT }).vars), THEME_SEED_DEFAULT.light), "浅色用默认主题的浅色 seed");
const nord = themeRoot({ mode: "dark", catalog, user: { ...APPEARANCE_DEFAULT, theme: { dark: NORD, light: NORD } } });
ok(same(seedsOf(nord.vars), nordFile.theme.dark!.seeds), "选了 Nord: seed 全换成主题的");
ok(nord.attrs["data-material"] === nordFile.theme.material, "材质取主题的");
ok(same(themeRoot({ mode: "dark", catalog: {}, user: { ...APPEARANCE_DEFAULT, theme: { dark: NORD } } }), base), "选中的主题插件停用了: 回到默认");
ok(themeRoot({ mode: "dark", catalog, user: { ...APPEARANCE_DEFAULT, theme: { dark: NORD }, accent: "#3A7BF6" } }).vars[SEED_VARS.accent] === "#3A7BF6", "外观强调色盖过主题的强调色");
ok(themeRoot({ mode: "dark", catalog: {}, user: { ...APPEARANCE_DEFAULT, accent: "#F43A10" } }).vars[SEED_VARS.accentText] === ink, "橙红强调色上的字是近黑, 同安卓 contrastOn");
ok(themeRoot({ mode: "dark", catalog: {}, user: { ...APPEARANCE_DEFAULT, accent: "#3B0764" } }).vars[SEED_VARS.accentText] === white, "深紫强调色上的字是白");
const rc = themeRoot({ mode: "light", catalog: {}, user: { ...APPEARANCE_DEFAULT, radius: 20, compact: true } }).vars;
ok(rc["--radius"] === "20px" && rc["--spacing"] === APPEARANCE.compactSpacing, "圆角与紧凑");
ok(themeRoot({ mode: "dark", catalog: {}, user: { ...APPEARANCE_DEFAULT, tweak: { contrast: 0.9 } } }).vars["--hx-contrast"] === "0.9", "用户层对比度经 ui.theme.resolve 生效");
const solid = themeRoot({ mode: "dark", catalog, user: { ...APPEARANCE_DEFAULT, theme: { dark: NORD } }, a11y: { reduceTransparency: true } });
ok(!/^#[0-9A-Fa-f]{8}$/.test(solid.vars[SEED_VARS.card]!), "减少透明度时面不透明");
const cache = themeCacheOf({ catalog, user: { ...APPEARANCE_DEFAULT, theme: { dark: NORD, light: NORD } } });
ok(cache.dark.attrs["data-hx-mode"] === "dark" && cache.light.attrs["data-hx-mode"] === "light", "首屏缓存两种模式各一份");
ok(same(parseAppearance({ theme: { dark: NORD, light: "../x" }, tweak: { contrast: 2, nope: 1 } }), { ...APPEARANCE_DEFAULT, theme: { dark: NORD }, tweak: { contrast: 1 } }), "主题选择与微调读回, 非法 id 丢掉, 数值钳制");
ok(parseAppearance({ theme: "nord", tweak: "x" }).theme === null && parseAppearance({ tweak: "x" }).tweak === null, "主题选择与微调的坏值按默认");

ok(same(parseAppearance({ accent: "red", radius: 7, compact: "yes" }), APPEARANCE_DEFAULT), "本机存的非法值按默认");
ok(same(parseAppearance({ accent: "#10A37F", radius: 16, compact: true, chat: "qq" }), { ...APPEARANCE_DEFAULT, accent: "#10A37F", radius: 16, compact: true, chat: "qq" }), "合法值原样读回");
ok(same(parseAppearance({ topicRef: "dot", topicRefBody: "local" }), { ...APPEARANCE_DEFAULT, topicRef: "dot", topicRefBody: "local" }), "议题引用版式与悬浮卡内容读回 (#1838)");
ok(same(parseAppearance({ topicRef: "bad", topicRefBody: "all" }), APPEARANCE_DEFAULT), "议题引用非法值按默认");
ok(parseAppearance({ chat: "wechat" }).chat === null, "认不出的聊天样式按默认");
ok(chatLookOf(APPEARANCE_DEFAULT) === "qq", "默认消息行是 QQ 左右气泡 (#803)");
ok(chatLookOf(parseAppearance({ chat: "multica" })) === "multica", "选了时间线保持时间线");
ok(parseAppearance({ chat: "still" }).chat === "still" && chatLookPick(parseAppearance({ chat: "still" })) === "still", "安卓存的 静 读回不丢, 设置页显示 静");
ok(chatLookOf(parseAppearance({ chat: "still" })) === "multica", "静在网页按时间线画 (回答不套气泡)");
ok(same(parseAppearance(null), APPEARANCE_DEFAULT), "没存过按默认");
ok(same(extLinkPrefsOf(APPEARANCE_DEFAULT), { look: "pill", title: true, card: true, site: true }), "外部链接默认胶囊, 三个开关都开 (#1852)");
ok(same(parseAppearance({ extLink: "raw", extLinkTitle: false, extLinkCard: true, extLinkSite: false }), { ...APPEARANCE_DEFAULT, extLink: "raw", extLinkTitle: false, extLinkSite: false }), "外部链接版式读回, 开关只存关掉的");
ok(parseAppearance({ extLink: "card" }).extLink === null, "外部链接非法版式按默认");
ok(parseAppearance({ turn: "locate" }).turn === "locate" && parseAppearance({ turn: "x" }).turn === null, "云 Agent 消息版式只认 latest / locate (#1835)");
ok(turnLayoutPref(APPEARANCE_DEFAULT) === "latest", "没选过是 顶到最新 (图例推荐, #1835)");
ok(chatInfoLookOf(APPEARANCE_DEFAULT) === "card", "群聊信息没选过是 卡片 (推荐, #25810)");
ok(chatFlowOf(APPEARANCE_DEFAULT) === "card" && parseAppearance({ chatFlow: "card" }).chatFlow === "card" && parseAppearance({ chatFlow: "x" }).chatFlow === null, "群流没选过是 一件事一张卡 (#2340 默认开)");
ok(parseAppearance({ chatFlow: "event" }).chatFlow === "event" && chatFlowOf(parseAppearance({ chatFlow: "event" })) === "event", "旧排法 逐条 仍可选并记住");
ok(parseAppearance({ chatInfo: "full" }).chatInfo === "full" && parseAppearance({ chatInfo: "now" }).chatInfo === null, "群聊信息只认 card / compact / full, 旧画法 now 不进设置");

ok(hostLookOf(APPEARANCE_DEFAULT) === "card", "主机墙默认卡片网格 (#34257 dstatus 式)");
ok(parseAppearance({ hosts: "grid" }).hosts === null, "认不出的主机墙样式按默认");
ok(hostLookOf(parseAppearance({ hosts: "list" })) === "list" && hostLookOf(parseAppearance({})) === "card", "主机墙样式读回, 默认卡片");
ok(parseAppearance({ hosts: "table" }).hosts === "list" && parseAppearance({ hosts: "rows" }).hosts === "list", "旧版的行 / 表格读成列表");

console.log(`appearance.check 通过 ${n} 项`);
