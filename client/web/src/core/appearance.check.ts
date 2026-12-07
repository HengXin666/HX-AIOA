// 用户外观的合成顺序 (#230 #497): node --import tsx client/web/src/core/appearance.check.ts (不进应用包)
import { APPEARANCE_DEFAULT, onAccentOf, parseAppearance, themeVars } from "./appearance-model";
import { APPEARANCE, THEME_VARS } from "./theme.gen";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const obj = (m: Map<string, string>) => Object.fromEntries(m);
const [ink, white] = APPEARANCE.onAccent;
const [CARD] = THEME_VARS.card;
const [POPOVER] = THEME_VARS.popover;

ok(themeVars(undefined, APPEARANCE_DEFAULT).size === 0, "全默认什么都不写, 画面与改动前一致");
ok(themeVars({}, APPEARANCE_DEFAULT).size === 0, "空主题插件什么都不写");
ok(same(obj(themeVars({ surface: "#111111" }, APPEARANCE_DEFAULT)), { [CARD]: "#111111", [POPOVER]: "#111111" }), "主题插件 surface 经别名改卡片与浮层");

const both = obj(themeVars({ accent: "#FF0000", border: "#222222" }, { ...APPEARANCE_DEFAULT, accent: "#3A7BF6" }));
for (const v of THEME_VARS.accent) ok(both[v] === "#3A7BF6", `用户强调色盖过主题插件的 (${v})`);
for (const v of THEME_VARS.onAccent) ok(both[v] === onAccentOf("#3A7BF6"), `强调色上的字按对比度补 (${v})`);
for (const v of THEME_VARS.border) ok(both[v] === "#222222", "主题插件的其他令牌保留");

ok(onAccentOf("#F43A10") === ink, "橙红上是近黑, 同安卓 contrastOn");
ok(onAccentOf("#3B0764") === white, "深紫上是白");

ok(same(obj(themeVars(undefined, { accent: null, radius: 20, compact: true })), { "--radius": "20px", "--spacing": APPEARANCE.compactSpacing }), "圆角与紧凑");

ok(same(parseAppearance({ accent: "red", radius: 7, compact: "yes" }), APPEARANCE_DEFAULT), "本机存的非法值按默认");
ok(same(parseAppearance({ accent: "#10A37F", radius: 16, compact: true }), { accent: "#10A37F", radius: 16, compact: true }), "合法值原样读回");
ok(same(parseAppearance(null), APPEARANCE_DEFAULT), "没存过按默认");

console.log(`appearance.check 通过 ${n} 项`);
