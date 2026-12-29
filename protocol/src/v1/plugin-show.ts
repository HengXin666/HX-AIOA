import { API_V1 } from "./constants";
import { CLIENT_ANY, CLIENT_KINDS, type ClientDecl, type ClientKind } from "./client-caps";
import { GH_SERVICE } from "./gh";

// 市场展示 (#203, 设计见 docs/design/plugin-market-v2.md 第 2, 3 节): 图标图片, 截图, 受控分类, 自由标签, 派生分面。
// 图片只来自插件目录 (仓库 PR / 私有仓库 push), 建索引时算 sha256, 服务端按 "版本 + sha256" 代理并核对。
export const PLUGIN_CATEGORIES = ["效率", "开发", "通知", "资讯", "社交", "媒体", "工具", "外观"] as const;
export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];
export const MAX_CATEGORIES = 2;
export const MAX_TAGS = 5;
export const MAX_TAG_LEN = 12;
export const MAX_GALLERY = 6;
export const MAX_CAPTION = 40;
// 插件头像包 (#2123 P4): 清单顶层 avatarPacks, 每包的图是插件目录 assets/ 下的方形图, 与图标同规格 (PNG/WebP ≤64KB)
export const MAX_AVATAR_PACKS = 4;
export const MAX_AVATAR_PACK_ITEMS = 64;
export const AVATAR_PACK_FORS = ["any", "agent", "gateway"] as const;
// 图标: 方形 PNG/WebP, ≤64KB, 边长 64 到 1024 (建议 256); 截图: PNG/WebP/JPEG, ≤400KB, 宽 ≤1600
export const ICON_MAX_BYTES = 64 * 1024;
export const ICON_MIN_PX = 64;
export const ICON_MAX_PX = 1024;
export const SHOT_MAX_BYTES = 400 * 1024;
export const SHOT_MAX_W = 1600;
export const ASSET_DIR = "assets/";
export const ICON_FORMATS = ["png", "webp"] as const;
export const SHOT_FORMATS = ["png", "webp", "jpeg"] as const;
export type ImageFormat = (typeof SHOT_FORMATS)[number];
export const IMAGE_MIME: Record<ImageFormat, string> = { png: "image/png", webp: "image/webp", jpeg: "image/jpeg" };
// 兜底图标 (lucide 名): iconImage 拉不到 → icon → 它
export const FALLBACK_ICON = "puzzle";

// 资源代理: 版本 + sha256 + 文件名 (只能在插件目录的 assets/ 下), 内容不变 URL 就不变, 可以永久缓存
export const PATH_PLUGIN_ASSET = `${API_V1}/plugin-asset/{id}/{version}/{sha}/{file}`;
const ASSET_RE = /^assets\/[\w-][\w.-]{0,63}\.(png|webp|jpe?g)$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;
export const isAssetPath = (v: unknown): v is string => typeof v === "string" && ASSET_RE.test(v) && !v.includes("..");

export type GalleryItem = { src: string; caption?: string; client?: ClientKind };
// 清单里的展示字段 (都可选; 官方源与私有源 CI 要求 category)
/** 清单里的一个头像包: id 在插件内唯一 (服务端对外是 <插件 id>/<id>), items 是 assets/ 下的图。 */
export type PluginAvatarPack = { id: string; name: string; for?: (typeof AVATAR_PACK_FORS)[number]; items: string[] };
export type PluginShow = { iconImage?: string; gallery?: GalleryItem[]; category?: PluginCategory[]; avatarPacks?: PluginAvatarPack[] };
// 下发给客户端的图片: 已经是代理地址
export type GalleryShot = { url: string; caption?: string; client?: ClientKind };

// 派生分面: 作者不用写, 服务端从清单算一次, 随列表下发
export type PluginFacets = {
  // 支持的端; ["*"] 表示全部端 (无界面)
  platforms: ClientDecl[];
  agent: boolean;
  server: boolean;
  // 连接的外部服务 (显示名), 如 GitHub; 空表示不出网
  external: string[];
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCategory = (v: unknown): v is PluginCategory => (PLUGIN_CATEGORIES as readonly unknown[]).includes(v);

/** 展示字段的格式; 返回错误文字, 没问题返回 null。文件本身 (格式, 大小, 尺寸) 由 CI 用 assetError 查。 */
export function showError(raw: Record<string, unknown>): string | null {
  if (raw.icon !== undefined && !(typeof raw.icon === "string" && /^[a-z0-9-]{1,40}$/.test(raw.icon))) return "icon 是 lucide 图标名 (小写字母数字和 -)";
  if (raw.iconImage !== undefined && !isAssetPath(raw.iconImage)) return `iconImage 只能是插件目录 ${ASSET_DIR} 下的 .png / .webp 文件`;
  if (raw.tags !== undefined) {
    const t = raw.tags;
    if (!Array.isArray(t) || t.length > MAX_TAGS || !t.every((x) => typeof x === "string" && x.trim() && [...x].length <= MAX_TAG_LEN)) return `tags 最多 ${MAX_TAGS} 个, 每个 1 到 ${MAX_TAG_LEN} 字`;
    if (new Set(t.map((x) => (x as string).toLowerCase())).size !== t.length) return "tags 有重复";
  }
  if (raw.category !== undefined) {
    const c = raw.category;
    if (!Array.isArray(c) || !c.length || c.length > MAX_CATEGORIES || !c.every(isCategory) || new Set(c).size !== c.length) return `category 是 1 到 ${MAX_CATEGORIES} 个: ${PLUGIN_CATEGORIES.join(", ")}`;
  }
  if (raw.gallery !== undefined) {
    const g = raw.gallery;
    if (!Array.isArray(g) || g.length > MAX_GALLERY) return `gallery 最多 ${MAX_GALLERY} 张`;
    for (const s of g) {
      if (!isObj(s) || !isAssetPath(s.src)) return `gallery 每项要有 src, 只能是插件目录 ${ASSET_DIR} 下的图片`;
      if (s.caption !== undefined && !(typeof s.caption === "string" && [...s.caption].length <= MAX_CAPTION)) return `gallery 的 caption 最多 ${MAX_CAPTION} 字`;
      if (s.client !== undefined && !(CLIENT_KINDS as readonly unknown[]).includes(s.client)) return `gallery 的 client 只能是 ${CLIENT_KINDS.join(" / ")}`;
      if (!Object.keys(s).every((k) => ["src", "caption", "client"].includes(k))) return "gallery 每项只能有 src, caption, client";
    }
  }
  return raw.avatarPacks === undefined ? null : avatarPacksError(raw.avatarPacks);
}

/** avatarPacks 的格式 (#2123 P4); 图片文件本身按图标规格由 CI 查。 */
export function avatarPacksError(v: unknown): string | null {
  if (!Array.isArray(v) || !v.length || v.length > MAX_AVATAR_PACKS) return `avatarPacks 是 1 到 ${MAX_AVATAR_PACKS} 个包`;
  const ids = new Set<string>();
  for (const p of v) {
    if (!isObj(p) || typeof p.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(p.id)) return "avatarPacks 每包要有 id (小写字母数字和 -, 最多 32 字)";
    if (ids.has(p.id)) return `avatarPacks 的 id ${p.id} 重复`;
    ids.add(p.id);
    if (typeof p.name !== "string" || !p.name.trim() || [...p.name].length > MAX_TAG_LEN) return `avatarPacks/${p.id} 的 name 是 1 到 ${MAX_TAG_LEN} 字`;
    if (p.for !== undefined && !(AVATAR_PACK_FORS as readonly unknown[]).includes(p.for)) return `avatarPacks/${p.id} 的 for 只能是 ${AVATAR_PACK_FORS.join(" / ")}`;
    const items = p.items;
    if (!Array.isArray(items) || !items.length || items.length > MAX_AVATAR_PACK_ITEMS || !items.every(isAssetPath)) return `avatarPacks/${p.id} 的 items 是 1 到 ${MAX_AVATAR_PACK_ITEMS} 张插件目录 ${ASSET_DIR} 下的图`;
    if (new Set(items).size !== items.length) return `avatarPacks/${p.id} 的 items 有重复`;
    if (!Object.keys(p).every((k) => ["id", "name", "for", "items"].includes(k))) return "avatarPacks 每包只能有 id, name, for, items";
  }
  return null;
}

/** 按图标规格查的图 (图标与头像包里的图): 方形 PNG/WebP ≤64KB。 */
export function iconAssetPaths(m: PluginShow): string[] {
  return [...new Set([...(m.iconImage ? [m.iconImage] : []), ...(m.avatarPacks ?? []).flatMap((p) => p.items)])];
}

/** 清单里用到的图片路径 (图标在前)。 */
export function assetPaths(m: PluginShow): string[] {
  return [...new Set([...(m.iconImage ? [m.iconImage] : []), ...(m.gallery ?? []).map((g) => g.src), ...(m.avatarPacks ?? []).flatMap((p) => p.items)])];
}

export type ImageInfo = { format: ImageFormat; w: number; h: number };

const u32be = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u24le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

function jpegSize(b: Uint8Array): ImageInfo | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    // SOF0..SOF15, 除去 DHT (C4), JPG (C8), DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { format: "jpeg", h: u16be(b, i + 5), w: u16be(b, i + 7) };
    i += 2 + u16be(b, i + 2);
  }
  return null;
}

/** 看文件头认格式与尺寸 (不看后缀); 认不出返回 null。 */
export function imageInfo(b: Uint8Array): ImageInfo | null {
  if (b.length >= 24 && u32be(b, 0) === 0x89504e47 && ascii(b, 12, 4) === "IHDR") return { format: "png", w: u32be(b, 16), h: u32be(b, 20) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) return jpegSize(b);
  if (b.length >= 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const kind = ascii(b, 12, 4);
    if (kind === "VP8 ") return { format: "webp", w: (b[26]! | (b[27]! << 8)) & 0x3fff, h: (b[28]! | (b[29]! << 8)) & 0x3fff };
    if (kind === "VP8L") {
      const v = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
      return { format: "webp", w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 };
    }
    if (kind === "VP8X") return { format: "webp", w: u24le(b, 24) + 1, h: u24le(b, 27) + 1 };
  }
  return null;
}

/** 一个图片文件是否合规: 图标方形 PNG/WebP ≤64KB, 截图 PNG/WebP/JPEG ≤400KB 宽 ≤1600。 */
export function assetError(path: string, b: Uint8Array, kind: "icon" | "shot"): string | null {
  const info = imageInfo(b);
  const icon = kind === "icon";
  const formats: readonly string[] = icon ? ICON_FORMATS : SHOT_FORMATS;
  if (!info || !formats.includes(info.format)) return `${path} 不是 ${formats.join(" / ")} 图片 (按文件头判断)`;
  const max = icon ? ICON_MAX_BYTES : SHOT_MAX_BYTES;
  if (b.length > max) return `${path} 有 ${Math.ceil(b.length / 1024)}KB, 上限 ${max / 1024}KB`;
  if (icon && (info.w !== info.h || info.w < ICON_MIN_PX || info.w > ICON_MAX_PX)) return `${path} 是 ${info.w}x${info.h}, 图标要方形, 边长 ${ICON_MIN_PX} 到 ${ICON_MAX_PX} (建议 256)`;
  if (!icon && (info.w > SHOT_MAX_W || info.w < 1 || info.h < 1)) return `${path} 宽 ${info.w}, 截图宽不能超过 ${SHOT_MAX_W}`;
  return null;
}

// 出网主机与依赖服务的显示名; 没登记的主机原样显示
const HOST_LABELS: Record<string, string> = { "github.com": "GitHub", "api.github.com": "GitHub", "*": "任意外部地址" };
const SERVICE_LABELS: Record<string, string> = { [GH_SERVICE]: "GitHub" };
const NET_PREFIX = "net:";

type FacetShape = { clients?: ClientDecl[]; agent?: unknown; server?: boolean; permissions?: string[]; requires?: Record<string, string>; optional?: Record<string, string> };

/** 从清单推分面: 平台 (clients, 不写按安卓), 需要 Agent, 带服务端, 连接外部服务 (net: 主机与依赖的服务)。 */
export function pluginFacets(m: FacetShape): PluginFacets {
  const hosts = (m.permissions ?? []).filter((p) => p.startsWith(NET_PREFIX)).map((p) => p.slice(NET_PREFIX.length));
  const svc = Object.keys({ ...m.requires, ...m.optional }).map((s) => SERVICE_LABELS[s]).filter((s): s is string => !!s);
  const external = [...new Set([...hosts.map((h) => HOST_LABELS[h] ?? h.replace(/^\*\./, "")), ...svc])];
  return { platforms: [...(m.clients ?? ["android"])], agent: !!m.agent, server: m.server === true, external };
}

/** 支持某个端: 写了 "*" (无界面) 也算。 */
export const facetHas = (f: PluginFacets, k: ClientKind): boolean => f.platforms.includes(CLIENT_ANY) || f.platforms.includes(k);

type Searchable = { id: string; name: string; summary?: string; tags?: string[]; category?: string[]; author?: string };

/** 本地搜索: 名字, 简介, 标签, 分类, 作者, id 做不分大小写的包含匹配; 空白分开的每个词都要命中。 */
export function pluginMatches(p: Searchable, q: string): boolean {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [p.id, p.name, p.summary ?? "", p.author ?? "", ...(p.tags ?? []), ...(p.category ?? [])].join("\n").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** 代理地址: 版本 + sha256 + 文件名。 */
export function assetUrl(id: string, version: string, path: string, sha: string): string {
  return PATH_PLUGIN_ASSET.replace("{id}", encodeURIComponent(id)).replace("{version}", encodeURIComponent(version)).replace("{sha}", sha).replace("{file}", encodeURIComponent(path.slice(ASSET_DIR.length)));
}
