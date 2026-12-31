// 切点 ui.theme.resolve 与 ui.theme.apply 的 core: 实现 (方案 v5 第 2.6 节): 纯函数, Web ThemeHost 与安卓 HxTheme 调同一份
// 合成顺序 (外层盖内层): HX-UI seed 皮肤 -> core: 默认 seed -> 选中主题 (extends 父主题在内层) -> 用户层 -> 无障碍保护
import { DEFAULT_MATERIAL, THEME_FONTS_CODE, THEME_FONTS_UI, THEME_MATERIALS, THEME_NUM_TOKENS, type HxTheme, type HxThemeMode, type ThemeFonts, type ThemeMaterial, type ThemeNumToken, type ThemeOverride, type ThemeSyntaxKey, type ThemeWallpaper } from "./plugin-theme";
import { THEME_MODES, THEME_SEEDS, modeContrast, seedsFrom3, solidSurfaces, type ThemeMode, type ThemeSeeds } from "./plugin-theme-color";
import { HX_SEED_DEFAULTS, SEED_CONTRAST_VAR, SEED_DEFAULT_CONTRAST, SEED_FONT_SIZE_VAR, SEED_MATERIAL_ATTR, SEED_VARS, THEME_SEED_DEFAULT, THEME_SIZES, THEME_SIZE_DEFAULT, type ThemeSize } from "./theme-seed.gen";

export * from "./theme-seed.gen";

export const UI_THEME_RESOLVE = "ui.theme.resolve";
export const UI_THEME_APPLY = "ui.theme.apply";
export const SEED_SKIN = "seed";
// 合成链每层的名字 (?aop 与排查时看), 主题层是 theme:<运行时 id>
export const THEME_LAYER = { hx: "hx-ui:seed", core: "core:default", user: "user", a11y: "a11y" } as const;
// extends 链最多几层, 超过的父主题不再往里找
export const THEME_EXTENDS_MAX = 8;
const BLUR_TOKENS = ["blurSidebar", "blurSurface", "blurOverlay", "noise"] as const satisfies readonly ThemeNumToken[];
const OPAQUE_SURFACES = ["canvas", "sidebar", "sheet", "card", "codeBg"] as const;
const MODE_ZH: Record<ThemeMode, string> = { dark: "深色", light: "浅色" };

export type ThemeA11y = { reduceMotion?: boolean; reduceTransparency?: boolean };
export type ThemeColors3 = { bg: string; fg: string; accent: string };
/** 用户层 (外观页自定义, 本机存): 基于当前主题的微调, 主题升级不丢; 三色按模式各一组。 */
export type ThemeTweak = {
  colors?: Partial<Record<ThemeMode, ThemeColors3>>;
  contrast?: number;
  material?: ThemeMaterial;
  tokens?: Partial<Record<ThemeNumToken, number>>;
  wallpaper?: boolean;
  overlayOpacity?: number;
  fonts?: ThemeFonts;
  size?: ThemeSize;
};
/** 切点 ui.theme.resolve 的入参: catalog 是已启用主题 (运行时 id -> 解析过的主题), pick 是深浅各选的主题 id, tweak 是本机存的原样。 */
export type ThemeResolveIn = { uid?: string; mode: ThemeMode; catalog: Readonly<Record<string, HxTheme>>; pick?: Partial<Record<ThemeMode, string>>; tweak?: unknown; a11y?: ThemeA11y };
export type ResolvedTheme = {
  mode: ThemeMode;
  seeds: ThemeSeeds;
  contrast: number;
  material: ThemeMaterial;
  tokens: Partial<Record<ThemeNumToken, number>>;
  overrides: Partial<Record<ThemeOverride, string>>;
  syntax: Partial<Record<ThemeSyntaxKey, string>>;
  fonts: ThemeFonts;
  size: ThemeSize;
  wallpaper: ThemeWallpaper | null;
  contrastFails: number;
  chain: string[];
  ignored: string[];
};
/** 切点 ui.theme.apply 的结果: 宿主写到根元素的输入变量与属性 (Web style / dataset, 安卓 HxTheme 的色值)。 */
export type ThemeApplied = { vars: Record<string, string>; attrs: Record<string, string> };

type O = Record<string, unknown>;
const isObj = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);
const inList = <T extends string | number>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));
const UNIT: readonly [number, number] = [0, 1];

/** 用户层原样 (本机存储可能是旧版或坏的) -> 合法的 ThemeTweak; 认不出的键与值进 ignored, 数值钳制。 */
export function parseThemeTweak(raw: unknown): { tweak: ThemeTweak; ignored: string[] } {
  const ignored: string[] = [];
  const tweak: ThemeTweak = {};
  if (raw === undefined || raw === null) return { tweak, ignored };
  if (!isObj(raw)) return { tweak, ignored: ["tweak (不是对象)"] };
  const skip = (k: string) => ignored.push(`tweak.${k}`);
  for (const [k, v] of Object.entries(raw)) {
    if (k === "colors" && isObj(v)) {
      const colors: Partial<Record<ThemeMode, ThemeColors3>> = {};
      for (const [m, c] of Object.entries(v)) {
        if (inList(THEME_MODES, m) && isObj(c) && typeof c.bg === "string" && typeof c.fg === "string" && typeof c.accent === "string") colors[m] = { bg: c.bg, fg: c.fg, accent: c.accent };
        else skip(`colors.${m}`);
      }
      tweak.colors = colors;
    } else if (k === "contrast" && num(v)) tweak.contrast = clamp(v, UNIT);
    else if (k === "material" && inList(THEME_MATERIALS, v)) tweak.material = v;
    else if (k === "tokens" && isObj(v)) {
      const t: Partial<Record<ThemeNumToken, number>> = {};
      for (const [n, x] of Object.entries(v)) {
        if (Object.hasOwn(THEME_NUM_TOKENS, n) && num(x)) t[n as ThemeNumToken] = clamp(x, THEME_NUM_TOKENS[n as ThemeNumToken]);
        else skip(`tokens.${n}`);
      }
      tweak.tokens = t;
    } else if (k === "wallpaper" && typeof v === "boolean") tweak.wallpaper = v;
    else if (k === "overlayOpacity" && num(v)) tweak.overlayOpacity = clamp(v, UNIT);
    else if (k === "fonts" && isObj(v)) {
      const f: ThemeFonts = {};
      if (inList(THEME_FONTS_UI, v.ui)) f.ui = v.ui;
      else if (v.ui !== undefined) skip("fonts.ui");
      if (inList(THEME_FONTS_CODE, v.code)) f.code = v.code;
      else if (v.code !== undefined) skip("fonts.code");
      tweak.fonts = f;
    } else if (k === "size" && inList(THEME_SIZES, v)) tweak.size = v;
    else skip(k);
  }
  return { tweak, ignored };
}

/** 选中主题与它的 extends 链, 从外到内; 没启用的父主题与环在 ignored 里说一句。 */
function extendsChain(id: string, catalog: ThemeResolveIn["catalog"], ignored: string[]): [string, HxTheme][] {
  const out: [string, HxTheme][] = [];
  let cur: string | undefined = id;
  while (cur) {
    const t: HxTheme | undefined = catalog[cur];
    if (!t) {
      ignored.push(out.length ? `主题 ${out[out.length - 1]![0]} 的 extends ${cur} 没启用, 跳过` : `主题 ${cur} 没启用, 回到默认`);
      break;
    }
    if (out.some(([x]) => x === cur)) {
      ignored.push(`主题 ${cur} 的 extends 成环, 停在这里`);
      break;
    }
    if (out.length >= THEME_EXTENDS_MAX) {
      ignored.push(`主题 ${id} 的 extends 超过 ${THEME_EXTENDS_MAX} 层, 更里面的不用`);
      break;
    }
    out.push([cur, t]);
    cur = t.extends;
  }
  return out;
}

function applyThemeLayer(r: ResolvedTheme, id: string, t: HxTheme, m: HxThemeMode): void {
  for (const k of THEME_SEEDS) if (!m.locked.includes(k)) r.seeds[k] = m.seeds[k];
  r.overrides = { ...r.overrides, ...m.overrides };
  r.syntax = { ...r.syntax, ...m.syntax };
  if (m.wallpaper) r.wallpaper = m.wallpaper;
  r.material = t.material;
  r.tokens = { ...r.tokens, ...t.tokens };
  r.fonts = { ...r.fonts, ...t.fonts };
  r.chain.push(`theme:${id}`);
}

function applyTweak(r: ResolvedTheme, tw: ThemeTweak): void {
  const colors = tw.colors?.[r.mode];
  if (colors) {
    const seeds = seedsFrom3(colors.bg, colors.fg, colors.accent);
    if (!seeds) r.ignored.push(`tweak.colors.${r.mode} (要是三个 #RRGGBB)`);
    else if (modeContrast({ seeds }, r.mode).fails > modeContrast({ seeds: r.seeds, overrides: r.overrides }, r.mode).fails) r.ignored.push(`tweak.colors.${r.mode} (对比度不够, 没采用)`);
    else r.seeds = seeds;
  }
  if (tw.contrast !== undefined) r.contrast = tw.contrast;
  if (tw.material) r.material = tw.material;
  if (tw.tokens) r.tokens = { ...r.tokens, ...tw.tokens };
  if (tw.wallpaper === false) r.wallpaper = null;
  if (tw.overlayOpacity !== undefined && r.wallpaper) r.wallpaper = { ...r.wallpaper, overlayOpacity: tw.overlayOpacity };
  if (tw.fonts) r.fonts = { ...r.fonts, ...tw.fonts };
  if (tw.size) r.size = tw.size;
  r.chain.push(THEME_LAYER.user);
}

/** 无障碍保护, 永远在最外层: 减少透明度时面不透明, blur 与噪点 0, 不画壁纸; 减少动效时 motionScale 0。 */
function applyA11y(r: ResolvedTheme, a: ThemeA11y): void {
  if (a.reduceTransparency) {
    const solid = solidSurfaces(r.seeds, r.mode);
    for (const k of OPAQUE_SURFACES) r.seeds[k] = solid[k];
    for (const k of BLUR_TOKENS) r.tokens[k] = 0;
    r.wallpaper = null;
  }
  if (a.reduceMotion) r.tokens.motionScale = 0;
  if (a.reduceTransparency || a.reduceMotion) r.chain.push(THEME_LAYER.a11y);
}

/** ui.theme.resolve 的 core: 实现。 */
export function resolveTheme(input: ThemeResolveIn): ResolvedTheme {
  const { mode } = input;
  // core: 默认写齐 14 个 seed, 盖住 HX-UI 默认; HX-UI 层留着是为了 seed 名单以后变多时有兜底
  const r: ResolvedTheme = { mode, seeds: { ...HX_SEED_DEFAULTS[mode], ...THEME_SEED_DEFAULT[mode] }, contrast: SEED_DEFAULT_CONTRAST, material: DEFAULT_MATERIAL, tokens: {}, overrides: {}, syntax: {}, fonts: {}, size: THEME_SIZE_DEFAULT, wallpaper: null, contrastFails: 0, chain: [THEME_LAYER.hx, THEME_LAYER.core], ignored: [] };
  const pick = input.pick?.[mode];
  if (pick) {
    for (const [id, t] of extendsChain(pick, input.catalog, r.ignored).reverse()) {
      const m = t[mode];
      if (m) applyThemeLayer(r, id, t, m);
      else r.ignored.push(`主题 ${id} 没有${MODE_ZH[mode]}, 这一层用默认`);
    }
  }
  if (input.tweak !== undefined) {
    const { tweak, ignored } = parseThemeTweak(input.tweak);
    r.ignored.push(...ignored);
    applyTweak(r, tweak);
  }
  if (input.a11y) applyA11y(r, input.a11y);
  r.contrastFails = modeContrast({ seeds: r.seeds, overrides: r.overrides, wallpaper: r.wallpaper }, mode).fails;
  return r;
}

/** ui.theme.apply 的 core: 实现: 合成结果 -> seed 皮肤的输入变量与根元素属性。 */
export function applyTheme(r: ResolvedTheme): ThemeApplied {
  const vars: Record<string, string> = Object.fromEntries(THEME_SEEDS.map((k) => [SEED_VARS[k], r.seeds[k]]));
  vars[SEED_CONTRAST_VAR] = String(r.contrast);
  vars[SEED_FONT_SIZE_VAR] = `${r.size}px`;
  return { vars, attrs: { "data-skin": SEED_SKIN, [SEED_MATERIAL_ATTR]: r.material, "data-hx-mode": r.mode } };
}
