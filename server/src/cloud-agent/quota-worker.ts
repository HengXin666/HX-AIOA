import { CLOUD_AGENT_TIMEOUT_MS, CLOUD_QUOTA_BATCH_CONCURRENCY, PATH_CLOUD_AGENT_ACCOUNT_QUOTAS } from "@hx-aioa/protocol";
import { GET, POST } from "../constants";
import { HEADER_GW_FILL, HEADER_GW_PLAN, type HubStub } from "../ctx/agents-route";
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

/** Worker 侧: 一批额度先问清单, 按 Hub 同样的并发自己等网关, 再交回内部 POST; 清单空或 Hub 没给清单时原样回它的答复。 */
export async function quotasViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, net: typeof fetch = fetch): Promise<Response | null> {
  if (req.method !== GET || !RE.test(url.pathname) || req.headers.has(HEADER_UPGRADE)) return null;
  const ask = new Headers(headers);
  ask.set(HEADER_GW_PLAN, ON);
  const first = await hub.fetch(new Request(req, { headers: ask }));
  if (first.headers.get(HEADER_GW_PLAN) !== ON) return first;
  const list = ((await first.json()) as { fetch: GwFetch[] }).fetch;
  const hits: GwHit[] = [];
  for (let i = 0; i < list.length; i += CLOUD_QUOTA_BATCH_CONCURRENCY) hits.push(...(await gwFetchAll(list.slice(i, i + CLOUD_QUOTA_BATCH_CONCURRENCY), net)).hits);
  const h = new Headers(headers);
  h.set(HEADER_GW_FILL, ON);
  h.set("Content-Type", "application/json");
  return hub.fetch(new Request(url, { method: POST, headers: h, body: JSON.stringify({ hits }) }));
}
