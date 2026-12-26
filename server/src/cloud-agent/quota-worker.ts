import { CLOUD_AGENT_TIMEOUT_MS, CLOUD_QUOTA_BATCH_CONCURRENCY, CLOUD_QUOTA_SERVE_MS, PATH_CLOUD_AGENT_ACCOUNT_QUOTAS, QUERY_CLOUD_AGENT_ACCOUNT_IDS } from "@hx-aioa/protocol";
import { GET, POST } from "../constants";
import { HEADER_GW_FILL, HEADER_GW_PLAN, type HubStub } from "../ctx/agents-route";
import { GW_NEXT_TTL_MS, gwNextWho } from "../ctx/agents-next";
import { HEADER_UPGRADE } from "../ctx/constants";
import { compilePath } from "../route-table";
import { quotaStale } from "./account-ops";
import { gwFetchAll, parseGwHits, type GwFetch, type GwHit } from "./gw-prefetch";
import { PREFIX, type CloudAgentService } from "./service";

// 一批账号额度的网关等待移出 DO (#23241): Worker 先问要取哪些, 自己等网关, 再把原文交回 Hub 在作用域里重放; 外部带来的两个头在 Worker 入口已剥掉
const ON = "1";
const RE = compilePath(PATH_CLOUD_AGENT_ACCOUNT_QUOTAS);

/** Hub 侧: 这批里缓存不新鲜也没在取的账号, 各一条要代取的额度 GET (地址与单个接口出网的完全一样); 全命中给空, 照原路回。 */
export async function quotaPlan(svc: CloudAgentService, id: string, ids: readonly string[], now = Date.now()): Promise<GwFetch[]> {
  const stale = quotaStale(svc, id, ids, now);
  if (!stale.length) return [];
  const d = await svc.direct(id);
  return stale.map((a) => ({ url: `${d.base}${PREFIX}/accounts/${encodeURIComponent(a)}/quota`, token: d.token, ms: CLOUD_AGENT_TIMEOUT_MS }));
}

/** Hub 侧: Worker 交回的结果里能重放的 (成功, 网关回错, 超时); Worker 连不上的不重放, 由 Hub 照原路现取。 */
export const quotaHits = (body: unknown): GwHit[] => parseGwHits(body).filter((h) => h.error === undefined || h.timeout === true);

// Worker 实例里按 (Authorization 摘要, 网关) 记的额度出网前缀与令牌 (#23241): 记着就一拍 (直接代取交回), 没记着两拍先问清单
const PREFIX_RE = /^(.*\/accounts\/)[^/]+\/quota$/;
type Known = { prefix: string; token: string; ms: number; at: number; got: Map<string, number> };
export class QuotaPlanCache {
  private readonly m = new Map<string, Known>();
  constructor(private readonly ttl = GW_NEXT_TTL_MS, private readonly max = 256) {}
  get(key: string, now = Date.now()): Known | null {
    const k = this.m.get(key);
    if (!k || now - k.at > this.ttl) return (this.m.delete(key), null);
    return k;
  }
  set(key: string, list: GwFetch[], now = Date.now()): void {
    const f = list[0];
    const p = f && PREFIX_RE.exec(f.url);
    if (!f || !p) return;
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string);
    this.m.set(key, { prefix: p[1]!, token: f.token, ms: f.ms, at: now, got: new Map() });
  }
  drop(key: string): void {
    this.m.delete(key);
  }
}
const plans = new QuotaPlanCache();
// 网关说令牌不认 (接入换了令牌): 这次不交回, Hub 照原路现取, 记着的作废
const AUTH_FAIL = new Set([401, 403]);

async function fetchPaced(list: GwFetch[], net: typeof fetch): Promise<GwHit[]> {
  const hits: GwHit[] = [];
  for (let i = 0; i < list.length; i += CLOUD_QUOTA_BATCH_CONCURRENCY) hits.push(...(await gwFetchAll(list.slice(i, i + CLOUD_QUOTA_BATCH_CONCURRENCY), net)).hits);
  return hits;
}

/**
 * Worker 侧: 记着这把令牌在这个网关的出网前缀就一拍: Worker 自己按 Hub 缓存时限跳过刚取过的账号, 其余按并发 2 代取, 带 fill 头一次交回 (Hub 缓存没命中又没代取到的照原路现取);
 * 没记着照两拍先问清单。清单空或 Hub 没给清单时原样回它的答复。
 */
export async function quotasViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, net: typeof fetch = fetch, cache: QuotaPlanCache = plans, now = Date.now()): Promise<Response | null> {
  const m = req.method === GET && !req.headers.has(HEADER_UPGRADE) ? RE.exec(url.pathname) : null;
  if (!m) return null;
  const who = await gwNextWho(req.headers.get("Authorization"));
  const key = who ? `${who}\n${m[1]}` : null;
  const known = key ? cache.get(key, now) : null;
  let list: GwFetch[];
  if (known) {
    const ids = [...new Set((url.searchParams.get(QUERY_CLOUD_AGENT_ACCOUNT_IDS) ?? "").split(",").filter(Boolean))];
    list = ids.filter((a) => now - (known.got.get(a) ?? 0) >= CLOUD_QUOTA_SERVE_MS).map((a) => ({ url: known.prefix + encodeURIComponent(a) + "/quota", token: known.token, ms: known.ms }));
  } else {
    const ask = new Headers(headers);
    ask.set(HEADER_GW_PLAN, ON);
    const first = await hub.fetch(new Request(req, { headers: ask }));
    if (first.headers.get(HEADER_GW_PLAN) !== ON) return first;
    list = ((await first.json()) as { fetch: GwFetch[] }).fetch;
    if (key) cache.set(key, list, now);
  }
  const all = await fetchPaced(list, net);
  const hits = all.filter((h) => h.status === undefined || !AUTH_FAIL.has(h.status));
  const k = key ? cache.get(key, now) : null;
  if (key && hits.length < all.length) cache.drop(key);
  else if (k) for (const h of hits) if (h.status !== undefined && h.status < 400) k.got.set(decodeURIComponent(h.url.slice(k.prefix.length).replace(/\/quota$/, "")), now);
  const h = new Headers(headers);
  h.set(HEADER_GW_FILL, ON);
  h.set("Content-Type", "application/json");
  return hub.fetch(new Request(url, { method: POST, headers: h, body: JSON.stringify({ hits }) }));
}
