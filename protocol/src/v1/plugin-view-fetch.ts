import { API_V1 } from "./constants";

// 客户端出网 (1.6, #1097): 界面列出想让客户端用用户自己的网络去取的请求, 客户端取完把回包交回插件再重画;
// 只能是 https 的 GET / POST, 不带凭据 (服务端存的令牌永不下发), 不认识这一项的客户端由服务端自己取
export const QUERY_VIEW_NET = "net";
export const VIEW_NET_ON = "1";
export const PATH_PLUGIN_VIEW_FETCHED = `${API_V1}/plugin-view/{id}/{view}/fetched`;
export const pluginViewFetchedPath = (plugin: string, view: string) => `${API_V1}/plugin-view/${encodeURIComponent(plugin)}/${encodeURIComponent(view)}/fetched`;
export const MAX_VIEW_FETCH = 6;
export const MAX_VIEW_FETCH_BODY = 2_000;
// 交回的回包上限: 一页收藏或放送表在 100KB 内
export const MAX_VIEW_FETCHED_BYTES = 200_000;
export const VIEW_FETCH_TIMEOUT_MS = 8_000;
const KEY_RE = /^[A-Za-z0-9:_.-]{1,120}$/;
const HEADER_OK = new Set(["accept", "content-type"]);

export type ViewFetch = { key: string; url: string; method?: "GET" | "POST"; body?: string; headers?: Record<string, string> };
/** 客户端交回: ok 为假时 status 0 表示网络不通或超时, 插件可改由服务端自己取。 */
export type ViewFetched = { key: string; ok: boolean; status: number; body?: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function fetchErr(f: unknown, i: number): string | null {
  const at = `fetch[${i}]`;
  if (!isObj(f) || typeof f.key !== "string" || !KEY_RE.test(f.key)) return `${at} 要有 key (字母数字与 :_.-)`;
  if (typeof f.url !== "string" || !f.url.startsWith("https://") || f.url.length > 1000) return `${at}.url 要是 https 地址`;
  if (f.method !== undefined && f.method !== "GET" && f.method !== "POST") return `${at}.method 只能是 GET 或 POST`;
  if (f.body !== undefined && (typeof f.body !== "string" || f.body.length > MAX_VIEW_FETCH_BODY)) return `${at}.body 至多 ${MAX_VIEW_FETCH_BODY} 字`;
  const h = f.headers;
  if (h !== undefined && !(isObj(h) && Object.entries(h).every(([k, v]) => HEADER_OK.has(k.toLowerCase()) && typeof v === "string"))) return `${at}.headers 只能带 Accept 与 Content-Type`;
  return null;
}

/** 界面的 fetch 一项: 至多 MAX_VIEW_FETCH 条, key 不重复。 */
export function checkViewFetch(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > MAX_VIEW_FETCH) return [`fetch 是至多 ${MAX_VIEW_FETCH} 个请求`];
  const errs = v.map(fetchErr).filter((e): e is string => !!e);
  if (!errs.length && new Set(v.map((f) => (f as ViewFetch).key)).size !== v.length) errs.push("fetch 的 key 重复");
  return errs;
}

/** 客户端交回的请求体; 不合法返回 null。 */
export function parseViewFetched(b: unknown): ViewFetched | null {
  if (!isObj(b) || typeof b.key !== "string" || !KEY_RE.test(b.key) || typeof b.ok !== "boolean") return null;
  const status = Number.isInteger(b.status) ? (b.status as number) : 0;
  if (b.body !== undefined && (typeof b.body !== "string" || b.body.length > MAX_VIEW_FETCHED_BYTES)) return null;
  return { key: b.key, ok: b.ok, status, ...(typeof b.body === "string" ? { body: b.body } : {}) };
}
