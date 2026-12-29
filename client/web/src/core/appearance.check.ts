// 用户外观的合成 (#230 #497): node --import tsx client/web/src/core/appearance.check.ts (不进应用包)
import { THEME_ON_ACCENT } from "@hx-aioa/protocol";
import { APPEARANCE_DEFAULT, chatFlowOf, chatInfoLookOf, hostLookOf, chatLookOf, extLinkPrefsOf, parseAppearance, themeVars, turnLayoutPref } from "./appearance-model";
import { APPEARANCE, THEME_VARS } from "./theme.gen";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const obj = (m: Map<string, string>) => Object.fromEntries(m);
const [ink, white] = THEME_ON_ACCENT;
const [CARD] = THEME_VARS.card;
const [POPOVER] = THEME_VARS.popover;
const all = (vars: Record<string, string>, names: readonly string[], want: string) => names.every((v) => vars[v] === want);

ok(themeVars(undefined, true, APPEARANCE_DEFAULT).size === 0, "全默认什么都不写, 画面与改动前一致");
ok(themeVars({ light: { card: "#111111" } }, true, APPEARANCE_DEFAULT).size === 0, "暗色下不取主题插件的亮色那份");
ok(same(obj(themeVars({ dark: { surface: "#111111" } }, true, APPEARANCE_DEFAULT)), { [CARD]: "#111111", [POPOVER]: "#111111" }), "主题插件 surface 经别名改卡片与浮层");

const both = obj(themeVars({ dark: { accent: "#FF0000", border: "#222222" } }, true, { ...APPEARANCE_DEFAULT, accent: "#3A7BF6" }));
ok(all(both, THEME_VARS.accent, "#3A7BF6"), "用户强调色盖过主题插件的");
ok(all(both, THEME_VARS.border, "#222222"), "主题插件的其他令牌保留");
ok(all(obj(themeVars(undefined, true, { ...APPEARANCE_DEFAULT, accent: "#F43A10" })), THEME_VARS.onAccent, ink), "橙红强调色上的字是近黑, 同安卓 contrastOn");
ok(all(obj(themeVars(undefined, true, { ...APPEARANCE_DEFAULT, accent: "#3B0764" })), THEME_VARS.onAccent, white), "深紫强调色上的字是白");
ok(all(obj(themeVars({ dark: { accent: "#3B0764" } }, true, APPEARANCE_DEFAULT)), THEME_VARS.onAccent, white), "主题插件只给强调色时也补字色");

ok(same(obj(themeVars(undefined, false, { ...APPEARANCE_DEFAULT, radius: 20, compact: true })), { "--radius": "20px", "--spacing": APPEARANCE.compactSpacing }), "圆角与紧凑");

ok(same(parseAppearance({ accent: "red", radius: 7, compact: "yes" }), APPEARANCE_DEFAULT), "本机存的非法值按默认");
ok(same(parseAppearance({ accent: "#10A37F", radius: 16, compact: true, chat: "qq" }), { ...APPEARANCE_DEFAULT, accent: "#10A37F", radius: 16, compact: true, chat: "qq" }), "合法值原样读回");
ok(same(parseAppearance({ topicRef: "dot", topicRefBody: "local" }), { ...APPEARANCE_DEFAULT, topicRef: "dot", topicRefBody: "local" }), "议题引用版式与悬浮卡内容读回 (#1838)");
ok(same(parseAppearance({ topicRef: "bad", topicRefBody: "all" }), APPEARANCE_DEFAULT), "议题引用非法值按默认");
ok(parseAppearance({ chat: "wechat" }).chat === null, "认不出的聊天样式按默认");
ok(chatLookOf(APPEARANCE_DEFAULT) === "qq", "默认消息行是 QQ 左右气泡 (#803)");
ok(chatLookOf(parseAppearance({ chat: "multica" })) === "multica", "选了时间线保持时间线");
ok(themeVars(undefined, true, { ...APPEARANCE_DEFAULT, chat: "qq" }).size === 0, "聊天样式不写主题变量");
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
ok(themeVars(undefined, true, { ...APPEARANCE_DEFAULT, hosts: "list" }).size === 0, "主机墙样式不写主题变量");

console.log(`appearance.check 通过 ${n} 项`);
