// hxaioa direct 的本地缓存 direct-cache.json (600): 读, 判新鲜, 过期才取, 写回; base 变了整份作废
import { existsSync, rmSync } from "node:fs";
import { readJson, writeJson } from "./config.mjs";
import { CACHE_FILE } from "./direct-config.mjs";

const MINUTE_MS = 60_000;
// 每种缓存一行: 新鲜多久, 按 id 分槽 (keyed) 还是整份一条
export const KINDS = {
  workspace: { ttlMs: 10 * MINUTE_MS, keyed: false, label: "工作区 (分组, Agent, 账号, 本地锁定)" },
  quota: { ttlMs: 5 * MINUTE_MS, keyed: true, label: "额度" },
};

const load = (base) => {
  const c = readJson(CACHE_FILE);
  return c.base === base ? c : { base };
};
const slot = (c, kind, key) => (KINDS[kind].keyed ? c[kind]?.[key] : c[kind]);

function put(c, kind, key, entry) {
  if (!KINDS[kind].keyed) c[kind] = entry;
  else if (entry) c[kind] = { ...(c[kind] ?? {}), [key]: entry };
  else if (c[kind]) delete c[kind][key];
}

export const isFresh = (kind, entry, now = Date.now()) => !!entry && entry.at <= now && now - entry.at < KINDS[kind].ttlMs;

/** 命中且新鲜直接返回, 不发请求; 否则 fetcher() 取一次写回。返回 { data, at, hit }。 */
export async function cached(creds, kind, key, fetcher, { refresh = false } = {}) {
  const hit = slot(load(creds.base), kind, key);
  if (!refresh && isFresh(kind, hit)) return { data: hit.data, at: hit.at, hit: true };
  const data = await fetcher();
  const at = Date.now();
  // 取的期间别的槽可能已写过, 写前重读
  const c = load(creds.base);
  put(c, kind, key, { at, data });
  writeJson(CACHE_FILE, c);
  return { data, at, hit: false };
}

/** 丢一项 (目标不存在或锁定后重取前用)。 */
export function drop(creds, kind, key) {
  const c = load(creds.base);
  put(c, kind, key, undefined);
  writeJson(CACHE_FILE, c);
}

/** direct cache 打印用: 每项年龄与是否新鲜。 */
export function cacheInfo(base, now = Date.now()) {
  const raw = readJson(CACHE_FILE);
  const c = load(base);
  const rows = Object.entries(KINDS).flatMap(([kind, k]) => {
    const entries = k.keyed ? Object.entries(c[kind] ?? {}) : c[kind] ? [["", c[kind]]] : [];
    return entries.map(([key, e]) => ({ kind, label: k.label, ...(key ? { key } : {}), ageS: Math.max(0, Math.round((now - e.at) / 1000)), ttlS: k.ttlMs / 1000, fresh: isFresh(kind, e, now) }));
  });
  return { file: CACHE_FILE, exists: existsSync(CACHE_FILE), base, otherBase: !!raw.base && raw.base !== base, rows };
}

export const clearCache = () => rmSync(CACHE_FILE, { force: true });
