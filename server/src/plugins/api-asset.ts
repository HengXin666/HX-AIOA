import { ASSET_DIR, IMAGE_MIME, PATH_PLUGIN_ASSET, SHA256_RE, imageInfo, isAssetPath, resolvePluginId } from "@hx-aioa/protocol";
import { CODE_NOT_FOUND, ERR_NO_RESOURCE, GET } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { fail, pathParam } from "../http";
import { acct } from "./allow-common";
import type { Located } from "./market";
import { privatePlugin } from "./private";
import { assetCap, installedAsset } from "./themes";

// 插件图标与截图代理 (#203): 只给索引里登记了的图, 拉到后核对 sha256; 放边缘缓存, 不写 DO
// 版本 + sha256 决定 URL, 内容不会变, 可以缓存一年; 缓存键是内部地址, 只有鉴权通过的请求才查得到
const CACHE_KEY = (src: string, id: string, sha: string) => `https://plugin-asset.aioa.internal/${src}/${id}/${sha}`;
const MAX_AGE_S = 31_536_000;
// 和文件下载一样: 就算被当成页面打开, 也不执行任何东西
const CSP = "sandbox; default-src 'none'";
const ERR_HASH = "图片与索引登记的 sha256 不一致";

const cache = () => (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;

export async function sha256Hex(b: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", b);
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** 核对内容: sha256 对得上且认得出是图片, 返回 MIME; 否则 null。 */
export async function verifyAsset(b: Uint8Array, sha: string): Promise<string | null> {
  if ((await sha256Hex(b)) !== sha) return null;
  const info = imageInfo(b);
  return info ? IMAGE_MIME[info.format] : null;
}

const headers = (type: string, scope: "public" | "private") => ({ "content-type": type, "cache-control": `${scope}, max-age=${MAX_AGE_S}, immutable`, "x-content-type-options": "nosniff", "content-security-policy": CSP });

/** 查边缘缓存, 没有就拉并核对; 核对不过回 502 且不缓存 (CDN 不同步时不会把错图缓存一年)。 */
export async function serveAsset(l: Located, path: string, sha: string, load: () => Promise<Uint8Array>): Promise<Response> {
  const key = new Request(CACHE_KEY(l.src.id, l.entry.id, sha));
  const c = cache();
  const hit = await c?.match(key);
  if (hit) return new Response(hit.body, { headers: headers(hit.headers.get("content-type") ?? IMAGE_MIME.png, "private") });
  let bytes: Uint8Array;
  try {
    bytes = await load();
  } catch {
    return fail(502, `拉不到 ${l.entry.id}/${path}`);
  }
  const type = await verifyAsset(bytes, sha);
  if (!type) return fail(502, ERR_HASH);
  await c?.put(key, new Response(bytes, { headers: headers(type, "public") })).catch(() => undefined);
  return new Response(bytes, { headers: headers(type, "private") });
}

async function asset(c: ReqCtx): Promise<Response> {
  acct(c);
  const none = () => fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
  const id = resolvePluginId(pathParam(c.params, 0));
  const version = pathParam(c.params, 1);
  const sha = pathParam(c.params, 2);
  const path = ASSET_DIR + pathParam(c.params, 3);
  if (!isAssetPath(path) || !SHA256_RE.test(sha)) return none();
  const l = await c.core.market.located(id).catch(() => null);
  if (!l) return none();
  // 私有源里还没放行的插件: 只有主人看得到, 图也一样
  if (!c.who.owner && privatePlugin(c.core, id, l.src.id) && !c.core.kernel.get(id)) return none();
  // 市场当前版本登记的图, 或已装版本主题快照里的图 (S1: 市场升了版本, 已装主题的预览与壁纸照样拿得到)
  const listed = l.entry.version === version && l.entry.assets?.[path] === sha;
  if (!listed && !installedAsset(c.core, id, version, path, sha)) return none();
  return serveAsset(l, path, sha, () => c.core.market.asset(l.src, id, path, assetCap(c.core, l, path)));
}

export const ASSET_ROUTES: Route[] = [route(GET, PATH_PLUGIN_ASSET, ROOM, asset)];
