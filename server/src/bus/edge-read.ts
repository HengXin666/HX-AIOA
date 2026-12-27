import { ACCESS_PREFIX, CTX_RELAY_FALLBACK_HEADER, EDGE_BOOT_HEADER, PATH_AVATAR, PATH_CHAT_MEMBERS, PATH_FILE_LINK, PATH_PLUGIN_CONTRIB, PATH_SETTINGS } from "@hx-aioa/protocol";
import { verifyAccess } from "../accounts/crypto";
import { bearerOf } from "../auth";
import { GET } from "../constants";
import type { HubStub } from "../ctx/agents-route";
import { HEADER_UPGRADE } from "../ctx/constants";
import { compilePath } from "../route-table";

// Web 启动读走 Worker 边缘缓存 (#2140): Worker 验访问令牌得到用户与会话, 同会话从 Hub 拿过且没过期的直接回, 不进主 Hub; 鉴权, 权限与内容仍由 Hub 原路由出
const ON = "1";
const HOST = "https://edge-read.aioa.internal/";
export const HEADER_EDGE_HITS = "X-Aioa-Edge-Hits";
export const EDGE_MISS = "edge_miss";
export const EDGE_HIT_PREFIX = "edge hit · ";
const HEADER_EDGE = "X-Aioa-Edge";
const HEADER_AT = "X-Aioa-Edge-At";
const HEADER_CC = "Cache-Control";
const HEADER_CC_KEEP = "X-Aioa-Edge-Cc";
const HEADER_SET_COOKIE = "Set-Cookie";
const BOOT_TTL_S = 30;
const AVATAR_TTL_S = 86_400;
const LINK_MAX_S = 600;
const LINK_MARGIN_S = 60;
const LINK_MIN_S = 5;
// 写版本要活得比带它的条目久: 过期后回到 "0" 时, 写之前存的条目都已过期
const WRITE_TTL_S = LINK_MAX_S;
const HITS_MAX = 100_000;
const READ_METHODS = new Set([GET, "HEAD", "OPTIONS"]);

type Ttl = (res: Response, now: number) => Promise<number>;
type Kind = { route: string; re: RegExp; boot: boolean; perWrite: boolean; ttl: Ttl };
const fixed = (s: number): Ttl => async () => s;
// 直链到期前 60 秒为止, 最长 10 分钟; 剩不到 5 秒不存
const linkTtl: Ttl = async (res, now) => {
  const body = (await res.clone().json().catch(() => null)) as { expires?: unknown } | null;
  const left = typeof body?.expires === "number" ? Math.floor((body.expires - now) / 1000) - LINK_MARGIN_S : 0;
  const s = Math.min(LINK_MAX_S, left);
  return s >= LINK_MIN_S ? s : 0;
};
const kind = (path: string, boot: boolean, perWrite: boolean, ttl: Ttl): Kind => ({ route: `${GET} ${path}`, re: compilePath(path), boot, perWrite, ttl });
// 设置, 贡献点, 成员只认启动窗口内的读 (之后推送帧触发的重取要新的); 头像按 id 不变, 直链到期前本身有效
const KINDS: Kind[] = [kind(PATH_SETTINGS, true, true, fixed(BOOT_TTL_S)), kind(PATH_PLUGIN_CONTRIB, true, true, fixed(BOOT_TTL_S)), kind(PATH_CHAT_MEMBERS, true, true, fixed(BOOT_TTL_S)), kind(PATH_AVATAR, false, false, fixed(AVATAR_TTL_S)), kind(PATH_FILE_LINK, false, true, linkTtl)];
export const EDGE_ROUTES = new Set(KINDS.map((k) => k.route));

export type EdgeStore = Pick<Cache, "match" | "put">;
const edgeOf = (): EdgeStore | null => (typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default);
type Who = { u: string; s: string };
type Opts = { store?: EdgeStore | null; now?: number; deploy?: string };

async function whoOf(req: Request, secret: string | undefined, now: number): Promise<Who | null> {
  const token = bearerOf(req);
  if (!secret || !token.startsWith(ACCESS_PREFIX)) return null;
  const c = await verifyAccess(secret, ACCESS_PREFIX, token, now).catch(() => null);
  return c ? { u: c.u, s: c.s } : null;
}

const enc = encodeURIComponent;
const writeKey = (w: Who) => `${HOST}w/${enc(w.u)}/${enc(w.s)}`;

async function writeVer(store: EdgeStore, w: Who): Promise<string> {
  const res = await store.match(writeKey(w)).catch(() => undefined);
  return (await res?.text().catch(() => "")) || "0";
}

/** 本会话的写经过 Worker (#2140): 写版本改成当前时刻, 之前按会话存的读全部不再命中; 进 Hub 前与回来后各升一次, 处理期间存的也作废。 */
export async function edgeNoteWrite(req: Request, secret: string | undefined, o: Opts = {}): Promise<void> {
  if (READ_METHODS.has(req.method)) return;
  const store = o.store === undefined ? edgeOf() : o.store;
  const now = o.now ?? Date.now();
  const w = store ? await whoOf(req, secret, now) : null;
  if (!store || !w) return;
  const ver = `${now}.${Math.random().toString(36).slice(2, 8)}`;
  await store.put(writeKey(w), new Response(ver, { headers: { [HEADER_CC]: `max-age=${WRITE_TTL_S}` } })).catch(() => undefined);
}

/** 本实例攒的命中数, 下一次进 Hub 时捎上 (实例回收前没进过 Hub 的会丢, 所以是下限)。 */
export class EdgeHits {
  private readonly m = new Map<string, number>();
  add(route: string): void {
    this.m.set(route, Math.min(HITS_MAX, (this.m.get(route) ?? 0) + 1));
  }
  take(): string | null {
    if (!this.m.size) return null;
    const out = JSON.stringify(Object.fromEntries(this.m));
    this.m.clear();
    return out;
  }
}
const tally = new EdgeHits();

/** Hub 计量入口读 Worker 捎来的命中数 (#2140): 只认名单里的路由, 记成 "edge hit · <路由>" 入口次数。 */
export function edgeHitsOf(req: Request): [string, number][] {
  try {
    const raw = JSON.parse(req.headers.get(HEADER_EDGE_HITS) ?? "null") as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") return [];
    return Object.entries(raw).flatMap(([r, n]) => (EDGE_ROUTES.has(r) && Number.isInteger(n) && (n as number) > 0 && (n as number) <= HITS_MAX ? [[EDGE_HIT_PREFIX + r, n as number] as [string, number]] : []));
  } catch {
    return [];
  }
}

// Cache API 按 max-age 自己清; 这里再按存入时刻核一次, 换实现或时钟偏也不回过期的
const fresh = (res: Response, now: number): boolean => {
  const at = Number(res.headers.get(HEADER_AT) ?? NaN);
  const ttl = Number(/max-age=(\d+)/.exec(res.headers.get(HEADER_CC) ?? "")?.[1] ?? NaN);
  return at > 0 && now - at < ttl * 1000;
};

const restore = (res: Response): Response => {
  const out = new Response(res.body, res);
  const cc = out.headers.get(HEADER_CC_KEEP);
  out.headers.delete(HEADER_CC_KEEP);
  out.headers.delete(HEADER_AT);
  if (cc) out.headers.set(HEADER_CC, cc);
  else out.headers.delete(HEADER_CC);
  out.headers.set(HEADER_EDGE, "hit");
  return out;
};

async function stored(res: Response, ttl: number, now: number): Promise<Response> {
  const h = new Headers(res.headers);
  const cc = h.get(HEADER_CC);
  if (cc) h.set(HEADER_CC_KEEP, cc);
  h.set(HEADER_CC, `max-age=${ttl}`);
  h.set(HEADER_AT, String(now));
  return new Response(await res.clone().arrayBuffer(), { status: res.status, headers: h });
}

/**
 * Worker 侧 Web 启动读 (#2140): 名单里的 GET, 令牌验得过, 设置 / 贡献点 / 成员还要带启动头, 按 部署 + 用户 + 会话 + 写版本 + 路径与查询 查边缘;
 * 命中直接回不进 Hub, 记一次命中; 没有就带 "回落 edge_miss" 进 Hub, 200 且不带 Set-Cookie 才按各类 TTL 存。不在名单, 没令牌, 没密钥, 没有 caches 一律返回 null 照原路。
 */
export async function edgeReadViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, secret: string | undefined, o: Opts = {}, hits: EdgeHits = tally): Promise<Response | null> {
  if (req.method !== GET || req.headers.has(HEADER_UPGRADE)) return null;
  const k = KINDS.find((x) => x.re.test(url.pathname));
  if (!k || (k.boot && req.headers.get(EDGE_BOOT_HEADER) !== ON)) return null;
  const store = o.store === undefined ? edgeOf() : o.store;
  const now = o.now ?? Date.now();
  const w = store ? await whoOf(req, secret, now) : null;
  if (!store || !w) return null;
  const ver = k.perWrite ? await writeVer(store, w) : "-";
  const key = `${HOST}r/${enc(o.deploy ?? "")}/${enc(w.u)}/${enc(w.s)}/${enc(ver)}/${enc(url.pathname + url.search)}`;
  const hit = await store.match(key).catch(() => undefined);
  if (hit && fresh(hit, now)) return hits.add(k.route), restore(hit);
  const ask = new Headers(headers);
  ask.set(CTX_RELAY_FALLBACK_HEADER, EDGE_MISS);
  const report = hits.take();
  if (report) ask.set(HEADER_EDGE_HITS, report);
  const res = await hub.fetch(new Request(url, { method: GET, headers: ask }));
  if (res.status !== 200 || res.headers.has(HEADER_SET_COOKIE)) return res;
  const ttl = await k.ttl(res, now);
  if (ttl > 0) await store.put(key, await stored(res, ttl, now)).catch(() => undefined);
  return res;
}
