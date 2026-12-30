import { THEME_MODES, THEME_SEEDS, isHexColor, lockedSemantic, modeContrast, type ContrastReport, type ThemeMode, type ThemeSeed, type ThemeSeeds } from "./plugin-theme-color";
import { SHOT_FORMATS, assetUrl, imageInfo, isAssetPath } from "./plugin-show";

export * from "./plugin-theme-color";

// 主题插件契约 hxTheme 1 (设计 docs/design/plugin-theme.md): 清单 contributes.themes[] 指向插件目录 themes/<主题 id>.json,
// 主题只有 hex 色, 枚举, 钳制过的数字与插件目录 assets/ 下的位图; 没有 CSS, 脚本, 外链。任何端写变量前都先过 parseThemeFile。
export const HX_THEME_VERSION = 1;
export const THEMES_POINT = "themes";
export const PLUGIN_KIND_THEME = "theme";
export const MAX_THEMES = 16;
export const MAX_THEME_BYTES = 128 * 1024;
// 主题运行时 id = <插件 id>--<主题 id>; 主题 id 因此不能含 "--"
export const THEME_ID_SEP = "--";
const THEME_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const isThemeId = (v: unknown): v is string => typeof v === "string" && THEME_ID_RE.test(v) && !v.includes(THEME_ID_SEP);
export const themeRuntimeId = (pluginId: string, themeId: string): string => `${pluginId}${THEME_ID_SEP}${themeId}`;
// 清单里一项主题: id 写 <插件 id>.<主题 id>, file 写 themes/<主题 id>.json
export const THEME_FILE_RE = /^themes\/([a-z0-9][a-z0-9-]{0,63})\.json$/;

/** 材质预设 (调研 5.3): 每档是一组数值令牌, 外观页 "平面 / 嵌板 / 壁纸" 是它的常用入口。 */
export const THEME_MATERIALS = ["flat", "paper", "glass", "relief", "solid"] as const;
export type ThemeMaterial = (typeof THEME_MATERIALS)[number];
export const DEFAULT_MATERIAL: ThemeMaterial = "flat";
export const THEME_FONTS_UI = ["inter", "noto", "system", "mono"] as const;
export const THEME_FONTS_CODE = ["mono", "system"] as const;
export type ThemeFonts = { ui?: (typeof THEME_FONTS_UI)[number]; code?: (typeof THEME_FONTS_CODE)[number] };
/** 材质数值令牌白名单与范围, 越界钳制 (elevation 是 0..5 档, v1 不收阴影串)。 */
export const THEME_NUM_TOKENS = {
  radius: [0, 24],
  radiusCard: [0, 32],
  radiusControl: [0, 20],
  hairline: [0, 2],
  borderWidth: [0, 3],
  elevationCard: [0, 5],
  elevationFloat: [0, 5],
  elevationPopover: [0, 5],
  blurSidebar: [0, 40],
  blurSurface: [0, 40],
  blurOverlay: [0, 40],
  noise: [0, 0.1],
  sheetGap: [0, 24],
  density: [0.85, 1.2],
  motionScale: [0, 2],
} as const satisfies Record<string, readonly [number, number]>;
export type ThemeNumToken = keyof typeof THEME_NUM_TOKENS;
// 浏览器与安卓没有原生窗口材质: 认得但 v1 忽略
const THEME_WINDOW_TOKENS = ["windowMaterial", "windowOpacity"];
/** 派生令牌白名单: 主题可以单独钉死, 其余由 seed 推导。 */
export const THEME_OVERRIDES = [
  "hover", "selected", "borderSubtle", "borderStrong", "textFaint", "textPlaceholder", "textDisabled", "icon",
  "composerBg", "userBubbleBg", "agentBubbleBg", "sidebarActiveBg", "sidebarHover", "tabActiveBg", "buttonBg", "buttonHover",
  "inputBg", "scrollbar", "scrollbarHover", "focusRing", "selection", "diffAdd", "diffDel", "diffAddText", "diffDelText",
  "accentSoft", "accentHover", "linkHover", "successTint", "warningTint", "dangerTint", "infoTint", "statusOnline",
  "statusBusy", "statusAway", "terminalBg", "terminalText", "popoverBg", "tooltipBg", "tooltipText", "overlay", "codeText",
] as const;
export type ThemeOverride = (typeof THEME_OVERRIDES)[number];
/** 代码高亮 18 个键, 与 Antigravity 主题同名, 方便移植。 */
export const THEME_SYNTAX = ["comment", "keyword", "function", "string", "number", "constant", "variable", "punctuation", "operator", "property", "className", "tag", "attrName", "attrValue", "builtin", "regex", "inserted", "deleted"] as const;
export type ThemeSyntaxKey = (typeof THEME_SYNTAX)[number];

export const WALL_REGIONS = ["window", "sidebar", "sheet"] as const;
export const WALL_FITS = ["cover", "contain", "tile"] as const;
export const WALL_POSITIONS = ["center", "top", "bottom", "left", "right"] as const;
export const WALL_MAX_BYTES = 600 * 1024;
export const WALL_MAX_W = 2560;
const WALL_MAX_BLUR = 40;
export type ThemeWallpaper = {
  region: (typeof WALL_REGIONS)[number];
  src: string;
  fit: (typeof WALL_FITS)[number];
  position: (typeof WALL_POSITIONS)[number];
  opacity: number;
  blur: number;
  overlay?: string;
  overlayOpacity: number;
};
/** 一个模式: 14 seed 必填; locked 是语义色里按锁定处理 (不采用) 的 seed。 */
export type HxThemeMode = { seeds: ThemeSeeds; overrides: Partial<Record<ThemeOverride, string>>; syntax: Partial<Record<ThemeSyntaxKey, string>>; wallpaper: ThemeWallpaper | null; locked: ThemeSeed[] };
export type HxTheme = {
  hxTheme: typeof HX_THEME_VERSION;
  id: string;
  name: string;
  author?: string;
  description?: string;
  extends?: string;
  previews: Partial<Record<ThemeMode, string>>;
  material: ThemeMaterial;
  fonts?: ThemeFonts;
  tokens: Partial<Record<ThemeNumToken, number>>;
  dark: HxThemeMode;
  light?: HxThemeMode;
};
export type ThemeParse = { theme: HxTheme; ignored: string[] } | { error: string };

const MAX_NAME = 40;
const MAX_DESC = 200;
const TOP_KEYS = ["hxTheme", "id", "name", "author", "description", "extends", "previews", "material", "fonts", "tokens", "dark", "light"];
const MODE_KEYS = ["seeds", "overrides", "syntax", "wallpaper"];
const WALL_KEYS = ["region", "src", "fit", "position", "opacity", "blur", "overlay", "overlayOpacity"];
const CTRL_RE = /[\u0000-\u001f\u007f-\u009f]/g;

type O = Record<string, unknown>;
const isObj = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);
const inList = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
class Bad extends Error {}
const bad = (msg: string): never => {
  throw new Bad(msg);
};

/** 文案: 去控制字符, 去首尾空白, 按字 (不是字节) 截断。 */
const clean = (v: string, max: number): string => [...v.replace(CTRL_RE, "").trim()].slice(0, max).join("");

function optText(raw: O, k: string, max: number, out: O): void {
  const v = raw[k];
  if (v === undefined) return;
  if (typeof v !== "string") bad(`${k} 要是字符串`);
  const s = clean(v as string, max);
  if (s) out[k] = s;
}

function clamp(at: string, v: number, [lo, hi]: readonly [number, number], ignored: string[]): number {
  if (v >= lo && v <= hi) return v;
  ignored.push(`${at} 越界, 钳到 ${v < lo ? lo : hi}`);
  return v < lo ? lo : hi;
}

/** 只收白名单键的颜色表; 未知键进 ignored, 值不是 hex 直接报错。 */
function colorMap<K extends string>(at: string, v: unknown, keys: readonly K[], ignored: string[]): Partial<Record<K, string>> {
  if (v === undefined) return {};
  if (!isObj(v)) return bad(`${at} 要是对象`);
  const out: Partial<Record<K, string>> = {};
  for (const [k, c] of Object.entries(v)) {
    if (!inList(keys, k)) {
      ignored.push(`${at}.${k} (不认识的键)`);
      continue;
    }
    if (!isHexColor(c)) bad(`${at}.${k} 要是 #RRGGBB 或 #RRGGBBAA`);
    out[k] = (c as string).toUpperCase();
  }
  return out;
}

function wallpaper(at: string, v: unknown, ignored: string[]): ThemeWallpaper | null {
  if (v === undefined || v === null) return null;
  if (!isObj(v)) return bad(`${at} 要是对象或 null`);
  for (const k of Object.keys(v)) if (!WALL_KEYS.includes(k)) ignored.push(`${at}.${k} (不认识的键)`);
  if (!isAssetPath(v.src)) bad(`${at}.src 只能是插件目录 assets/ 下的 .png / .webp / .jpeg`);
  const pick = <T extends string>(k: string, list: readonly T[]): T => (v[k] === undefined ? list[0]! : inList(list, v[k]) ? (v[k] as T) : bad(`${at}.${k} 只能是 ${list.join(" / ")}`));
  const unit = (k: string, def: number): number => (v[k] === undefined ? def : num(v[k]) ? clamp(`${at}.${k}`, v[k] as number, [0, 1], ignored) : bad(`${at}.${k} 要是 0 到 1 的数`));
  const blur = v.blur === undefined ? 0 : num(v.blur) ? clamp(`${at}.blur`, v.blur, [0, WALL_MAX_BLUR], ignored) : bad(`${at}.blur 要是数`);
  if (v.overlay !== undefined && !isHexColor(v.overlay)) bad(`${at}.overlay 要是 #RRGGBB 或 #RRGGBBAA`);
  return {
    region: pick("region", WALL_REGIONS),
    src: v.src as string,
    fit: pick("fit", WALL_FITS),
    position: pick("position", WALL_POSITIONS),
    opacity: unit("opacity", 1),
    blur,
    ...(v.overlay ? { overlay: (v.overlay as string).toUpperCase() } : {}),
    overlayOpacity: unit("overlayOpacity", 0),
  };
}

function modeOf(mode: ThemeMode, v: unknown, ignored: string[]): HxThemeMode {
  if (!isObj(v)) return bad(`${mode} 要是对象`);
  for (const k of Object.keys(v)) if (!MODE_KEYS.includes(k)) ignored.push(`${mode}.${k} (不认识的键)`);
  if (!isObj(v.seeds)) return bad(`${mode}.seeds 要写齐 ${THEME_SEEDS.length} 个: ${THEME_SEEDS.join(", ")}`);
  const missing = THEME_SEEDS.filter((k) => (v.seeds as O)[k] === undefined);
  if (missing.length) bad(`${mode}.seeds 缺 ${missing.join(", ")}`);
  const seeds = colorMap(`${mode}.seeds`, v.seeds, THEME_SEEDS, ignored) as ThemeSeeds;
  const m: HxThemeMode = { seeds, overrides: colorMap(`${mode}.overrides`, v.overrides, THEME_OVERRIDES, ignored), syntax: colorMap(`${mode}.syntax`, v.syntax, THEME_SYNTAX, ignored), wallpaper: wallpaper(`${mode}.wallpaper`, v.wallpaper, ignored), locked: lockedSemantic(seeds, mode) };
  for (const k of m.locked) ignored.push(`${mode}.seeds.${k} (语义色锁定: 色相离标准太远或对比度不够, 用宿主标准色)`);
  return m;
}

function tokens(v: unknown, ignored: string[]): Partial<Record<ThemeNumToken, number>> {
  if (v === undefined) return {};
  if (!isObj(v)) return bad("tokens 要是对象");
  const out: Partial<Record<ThemeNumToken, number>> = {};
  for (const [k, x] of Object.entries(v)) {
    if (THEME_WINDOW_TOKENS.includes(k)) {
      ignored.push(`tokens.${k} (窗口材质 v1 不支持)`);
      continue;
    }
    if (!Object.hasOwn(THEME_NUM_TOKENS, k)) {
      ignored.push(`tokens.${k} (不认识的键)`);
      continue;
    }
    if (!num(x)) bad(`tokens.${k} 要是数`);
    out[k as ThemeNumToken] = clamp(`tokens.${k}`, x as number, THEME_NUM_TOKENS[k as ThemeNumToken], ignored);
  }
  return out;
}

function parse(raw: unknown, ignored: string[]): HxTheme {
  if (!isObj(raw)) return bad("主题文件要是对象");
  if (JSON.stringify(raw).length > MAX_THEME_BYTES) bad(`主题文件超过 ${MAX_THEME_BYTES / 1024}KB`);
  if (raw.hxTheme !== HX_THEME_VERSION) bad(`要写 hxTheme: ${HX_THEME_VERSION}`);
  if (!isThemeId(raw.id)) bad("id 只能是小写字母数字和 -, 最多 64 字, 不含 --");
  if (typeof raw.name !== "string" || !clean(raw.name, MAX_NAME)) bad("要有 name");
  for (const k of Object.keys(raw)) if (!TOP_KEYS.includes(k)) ignored.push(`${k} (不认识的键)`);
  if (raw.dark === undefined) bad("要有 dark (深色必填, 浅色可选)");
  const t: HxTheme = { hxTheme: HX_THEME_VERSION, id: raw.id as string, name: clean(raw.name as string, MAX_NAME), previews: {}, material: DEFAULT_MATERIAL, tokens: tokens(raw.tokens, ignored), dark: modeOf("dark", raw.dark, ignored) };
  optText(raw, "author", MAX_NAME, t as unknown as O);
  optText(raw, "description", MAX_DESC, t as unknown as O);
  if (raw.extends !== undefined) {
    const e = raw.extends;
    const cut = typeof e === "string" ? e.lastIndexOf(THEME_ID_SEP) : -1;
    if (cut <= 0 || !isThemeId((e as string).slice(cut + THEME_ID_SEP.length))) bad("extends 要写 <插件 id>--<主题 id>");
    t.extends = e as string;
  }
  if (raw.material !== undefined) t.material = inList(THEME_MATERIALS, raw.material) ? raw.material : bad(`material 只能是 ${THEME_MATERIALS.join(" / ")}`);
  if (raw.fonts !== undefined) {
    const f = raw.fonts;
    if (!isObj(f)) bad("fonts 要是对象");
    const fo = f as O;
    if (fo.ui !== undefined && !inList(THEME_FONTS_UI, fo.ui)) bad(`fonts.ui 只能是 ${THEME_FONTS_UI.join(" / ")}`);
    if (fo.code !== undefined && !inList(THEME_FONTS_CODE, fo.code)) bad(`fonts.code 只能是 ${THEME_FONTS_CODE.join(" / ")}`);
    for (const k of Object.keys(fo)) if (k !== "ui" && k !== "code") ignored.push(`fonts.${k} (不认识的键)`);
    t.fonts = { ...(fo.ui ? { ui: fo.ui as ThemeFonts["ui"] } : {}), ...(fo.code ? { code: fo.code as ThemeFonts["code"] } : {}) };
  }
  if (raw.previews !== undefined) {
    if (!isObj(raw.previews)) bad("previews 要是对象");
    for (const [k, p] of Object.entries(raw.previews as O)) {
      if (!inList(THEME_MODES, k)) ignored.push(`previews.${k} (不认识的键)`);
      else if (!isAssetPath(p)) bad(`previews.${k} 只能是插件目录 assets/ 下的图片`);
      else t.previews[k] = p;
    }
  }
  if (raw.light !== undefined) t.light = modeOf("light", raw.light, ignored);
  return t;
}

/** 校验并规整一份主题文件: 结构, id, 14 seed 齐 (深色必填, 浅色可选), hex, 枚举, 白名单, 钳制, 文案, 资源路径; 认得但不用的进 ignored。 */
export function parseThemeFile(raw: unknown): ThemeParse {
  const ignored: string[] = [];
  try {
    return { theme: parse(raw, ignored), ignored };
  } catch (e) {
    if (e instanceof Bad) return { error: e.message };
    throw e;
  }
}

/** 主题某个模式的对比度; 没有这个模式返回 null。 */
export function themeContrast(t: HxTheme, mode: ThemeMode): ContrastReport | null {
  const m = t[mode];
  return m ? modeContrast(m, mode) : null;
}

export const themeModes = (t: HxTheme): ThemeMode[] => THEME_MODES.filter((m) => t[m] !== undefined);

/** 主题用到的插件资源 (预览图与壁纸), 建索引时算 sha256。 */
export function themeAssetPaths(t: HxTheme): string[] {
  const walls = themeModes(t).flatMap((m) => (t[m]!.wallpaper ? [t[m]!.wallpaper!.src] : []));
  return [...new Set([...Object.values(t.previews), ...walls])];
}

export type ThemeAssets = { previews: Partial<Record<ThemeMode, string>>; wallpapers: Partial<Record<ThemeMode, string>>; missing: string[] };

/** 资源路径换成现有资源代理地址 (版本 + sha256); 索引里没有 sha256 的列进 missing, 客户端当没给。 */
export function resolveThemeAssets(t: HxTheme, plugin: { id: string; version: string; assets: Record<string, string> }): ThemeAssets {
  const out: ThemeAssets = { previews: {}, wallpapers: {}, missing: [] };
  const url = (p: string) => {
    const sha = plugin.assets[p];
    if (!sha) out.missing.push(p);
    return sha ? assetUrl(plugin.id, plugin.version, p, sha) : undefined;
  };
  for (const m of themeModes(t)) {
    const p = t.previews[m];
    const pu = p ? url(p) : undefined;
    if (pu) out.previews[m] = pu;
    const w = t[m]!.wallpaper;
    const wu = w ? url(w.src) : undefined;
    if (wu) out.wallpapers[m] = wu;
  }
  out.missing = [...new Set(out.missing)];
  return out;
}

/** 壁纸文件是否合规: PNG / WebP / JPEG (按文件头), ≤ WALL_MAX_BYTES, 宽 ≤ WALL_MAX_W; v1 不收 SVG 与视频。 */
export function wallAssetError(path: string, b: Uint8Array): string | null {
  const info = imageInfo(b);
  if (!info || !(SHOT_FORMATS as readonly string[]).includes(info.format)) return `${path} 不是 ${SHOT_FORMATS.join(" / ")} 图片 (按文件头判断)`;
  if (b.length > WALL_MAX_BYTES) return `${path} 有 ${Math.ceil(b.length / 1024)}KB, 壁纸上限 ${WALL_MAX_BYTES / 1024}KB`;
  if (info.w > WALL_MAX_W || info.w < 1 || info.h < 1) return `${path} 宽 ${info.w}, 壁纸宽不能超过 ${WALL_MAX_W}`;
  return null;
}

export const THEME_PARTS = ["colors", "material", "wallpaper", "fonts", "syntax"] as const;
export type ThemePart = (typeof THEME_PARTS)[number];
/** 市场索引里一个主题的预览: 卡片直接用 seed 画迷你窗口, 不下载图。 */
export type ThemePreview = { id: string; name: string; modes: ThemeMode[]; seeds: Partial<Record<ThemeMode, ThemeSeeds>>; material: ThemeMaterial; parts: ThemePart[]; contrastFails: number };

export function themePreview(pluginId: string, t: HxTheme): ThemePreview {
  const modes = themeModes(t);
  const has = (f: (m: HxThemeMode) => boolean) => modes.some((m) => f(t[m]!));
  const parts: ThemePart[] = ["colors"];
  if (t.material !== DEFAULT_MATERIAL || Object.keys(t.tokens).length) parts.push("material");
  if (has((m) => !!m.wallpaper)) parts.push("wallpaper");
  if (t.fonts && Object.keys(t.fonts).length) parts.push("fonts");
  if (has((m) => Object.keys(m.syntax).length > 0)) parts.push("syntax");
  return { id: themeRuntimeId(pluginId, t.id), name: t.name, modes, seeds: Object.fromEntries(modes.map((m) => [m, t[m]!.seeds])), material: t.material, parts, contrastFails: modes.reduce((n, m) => n + (themeContrast(t, m)?.fails ?? 0), 0) };
}
