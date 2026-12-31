// 外观页 (方案 v5 W2) 的纯逻辑: node --import tsx client/web/src/core/look.check.ts (不进应用包)
import { parseThemeFile, SEED_VARS, THEME_SEED_DEFAULT, type HxTheme } from "@hx-aioa/protocol";
import { APPEARANCE_DEFAULT, parseAppearance, type Appearance } from "./appearance-model";
import { themeRoot } from "./theme-root";
import { BUILTIN_THEME, colorsOf, contrastOf, patchTweak, pickedPreset, presetsOf, readability, resolvedFor, shellLookOf, themeWithPreset, tweakWithColors, tweakWithLook } from "./theme-look";
import nordRaw from "../../../../plugins/hengxin666.theme-nord/themes/nord.json";
import vesperRaw from "../../../../plugins/hengxin666.theme-vesper/themes/vesper.json";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const themeOf = (raw: unknown): HxTheme => {
  const r = parseThemeFile(raw);
  if ("error" in r) throw new Error(r.error);
  return r.theme;
};
const NORD = "hengxin666.theme-nord--nord";
const VESPER = "hengxin666.theme-vesper--vesper";
const catalog = { [NORD]: themeOf(nordRaw), [VESPER]: themeOf(vesperRaw) };
const user = (patch: Partial<Appearance>): Appearance => ({ ...APPEARANCE_DEFAULT, ...patch });
const root = (a: Appearance, mode: "dark" | "light" = "dark") => themeRoot({ mode, catalog, user: a });

// 材质三档
ok(shellLookOf(resolvedFor(APPEARANCE_DEFAULT, "dark", catalog)) === "inset", "默认材质是嵌板");
const flat = tweakWithLook(null, "flat");
ok(same(flat, { material: "flat", tokens: { sheetGap: 0 } }), "平面 = flat + 缝 0");
const flatRoot = root(user({ tweak: flat }));
ok(flatRoot.attrs["data-hx-look"] === "flat" && flatRoot.attrs["data-material"] === "flat", "平面落到根元素");
ok(flatRoot.vars["--hx-sheet-gap"] === "0px" && "--hx-sheet-bg" in flatRoot.vars, "平面多写 HX-UI SHELL_LOOKS 的缝与面底");
const wall = tweakWithLook(flat, "wallpaper");
ok(same(wall, { material: "glass", wallpaper: true }), "壁纸 = glass + 壁纸开, 去掉平面的缝");
const wallRoot = root(user({ tweak: wall }));
ok(wallRoot.attrs["data-hx-look"] === "wallpaper" && wallRoot.attrs["data-material"] === "glass" && !("--hx-sheet-gap" in wallRoot.vars), "壁纸落到根元素: glass 材质, 不写平面变量");
ok(same(tweakWithLook({ material: "flat", tokens: { sheetGap: 0, radius: 6 }, size: 13 }, "inset"), { material: "flat", tokens: { radius: 6 }, size: 13 }), "回到嵌板只去掉缝, 别的微调留着");
ok(root(user({ tweak: tweakWithLook(null, "inset") })).attrs["data-hx-look"] === "inset", "嵌板落到根元素");

// 用户层的增删
ok(patchTweak({ contrast: 0.7 }, { contrast: undefined }) === null, "改完是空的不存");
ok(same(patchTweak(null, { size: 12 }), { size: 12 }), "从空开始写一项");
ok(contrastOf(null) === 50 && contrastOf({ contrast: 0.9 }) === 90, "对比度滑块 0..100, 默认 50");
ok(root(user({ tweak: { contrast: 0.8 } })).vars["--hx-contrast"] === "0.8", "对比度经 ui.theme.resolve 写成 --hx-contrast");

// 自定义三色
const base = resolvedFor(APPEARANCE_DEFAULT, "dark", catalog);
const c0 = colorsOf(base, null);
ok(c0.bg === THEME_SEED_DEFAULT.dark.sheet.slice(0, 7).toUpperCase() && c0.fg.length === 7 && c0.accent.length === 7, "没改过时三色取当前主题的 背景 / 前景 / 强调色");
const mine = { bg: "#1B1D24", fg: "#E6E8EE", accent: "#5B8CFF" };
const tw = tweakWithColors(null, "dark", mine);
const mineRoot = root(user({ tweak: tw }));
ok(mineRoot.vars[SEED_VARS.sheet] === "#1B1D24" && mineRoot.vars[SEED_VARS.accent] === "#5B8CFF", "三色经 seedsFrom3 扩成整套 seed");
ok(colorsOf(resolvedFor(user({ tweak: tw }), "dark", catalog), tw) === mine, "改过就显示改过的");
ok(same(seedsOfLight(root(user({ tweak: tw }), "light")), seedsOfLight(root(APPEARANCE_DEFAULT, "light"))), "深色的三色不影响浅色");
ok(tweakWithColors(tw, "dark", null) === null, "用回主题颜色: 清掉这个模式");
const bad = tweakWithColors(null, "dark", { bg: "#202020", fg: "#2A2A2A", accent: "#262626" });
const badR = resolvedFor(user({ tweak: bad }), "dark", catalog);
ok(badR.ignored.some((s) => s.startsWith("tweak.colors.dark")) && badR.seeds.sheet === base.seeds.sheet, "看不清的三色不采用, 留主题原色");
ok(readability({ ...base.seeds, text: "#2A2A2A", textMuted: "#262626" }, "dark").fails > 0, "可读性检查数得出不达标");
ok(readability(base.seeds, "dark").fails === base.contrastFails, "可读性与合成结果的 contrastFails 同一把尺子 (themeContrast)");
ok(readability(resolvedFor(user({ tweak: tw }), "dark", catalog).seeds, "dark").fails === 0, "示例自定义三色全部达标");

// 预设
const ps = presetsOf(catalog);
ok(ps[0]!.id === BUILTIN_THEME && same(ps[0]!.modes, ["dark", "light"]), "预设第一个是内置, 深浅都有");
ok(same(ps.slice(1).map((p) => p.id), [NORD, VESPER]) && ps.every((p) => p.seeds.dark), "已启用主题按名字排在后面, 都有深色");
ok(!ps[1]!.modes.includes("light"), "只有深色的主题标得出来");
ok(pickedPreset(user({ theme: { dark: NORD } }), "dark", catalog) === NORD && pickedPreset(user({ theme: { dark: "x--gone" } }), "dark", catalog) === BUILTIN_THEME, "选中的主题停用了算内置");
ok(themeWithPreset(BUILTIN_THEME) === null && same(themeWithPreset(NORD), { dark: NORD, light: NORD }), "选预设深浅两边同用, 内置是清掉");
ok(root(user({ theme: themeWithPreset(NORD) }), "light").vars[SEED_VARS.sheet] === THEME_SEED_DEFAULT.light.sheet, "主题没有浅色: 浅色下回到内置");

// 字体与字号
const fontRoot = root(user({ tweak: { fonts: { ui: "noto", code: "system" }, size: 12 } }));
ok(fontRoot.attrs["data-font-ui"] === "noto" && fontRoot.attrs["data-font-code"] === "system", "字体落到根元素属性");
ok(fontRoot.vars["--hx-font-size"] === "12px", "字号写成 HX-UI --hx-font-size");
ok(root(APPEARANCE_DEFAULT).vars["--hx-font-size"] === "14px", "默认 14");

// 存取
const full = { theme: { dark: NORD, light: NORD }, tweak: { colors: { dark: mine }, contrast: 0.6, material: "glass", wallpaper: true, fonts: { ui: "system" }, size: 13 } };
ok(same(parseAppearance(full), { ...APPEARANCE_DEFAULT, ...full }), "外观页写的整套微调原样读回");

function seedsOfLight(r: { vars: Record<string, string> }) {
  return Object.values(SEED_VARS).map((v) => r.vars[v]);
}

console.log(`look.check 通过 ${n} 项`);
