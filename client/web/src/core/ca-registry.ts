import {
  CA_GATEWAY_HEALTH_PATH,
  CLOUD_AGENT_HEALTH_MS,
  PATH_CLOUD_AGENT_REGISTRY,
  type CachedCloudRegistry,
  type CloudAgentGatewayInput,
  type CloudRegistryGateway,
  caRegistryDecide,
  caRegistryEtag,
  caRegistryKey,
  parseCaRegistry,
} from "@hx-aioa/protocol";
import { ApiError, apiRaw, currentUser } from "./auth";
import { caAddGateway, caDropGateway, caHealth, caNotify, caRenameGateway } from "./cloud-agent";

// 网关登记清单 (#1737 P1): localStorage 缓存 24 小时, 命中零请求; 过期带 If-None-Match 验; 自己增删改先作废; CF 连不上用旧缓存
const TXT_BAD = "云 Agent 接入清单读不出来";
const uidOf = () => currentUser()?.id ?? "";

function read(uid: string): CachedCloudRegistry | null {
  try {
    const raw = JSON.parse(localStorage.getItem(caRegistryKey(uid)) ?? "null") as { at?: unknown } | null;
    const reg = parseCaRegistry(raw);
    return reg && typeof raw?.at === "number" ? { ...reg, at: raw.at } : null;
  } catch {
    return null;
  }
}

function write(uid: string, c: CachedCloudRegistry): void {
  if (uid) localStorage.setItem(caRegistryKey(uid), JSON.stringify(c));
}

/** 作废本机清单: 自己增删改, 或网关回 401 (主人密钥失效) 时调, 下次用时重取。 */
export function caRegistryDrop(): void {
  const uid = uidOf();
  if (uid) localStorage.removeItem(caRegistryKey(uid));
}

async function load(force: boolean): Promise<CloudRegistryGateway[]> {
  const uid = uidOf();
  const now = Date.now();
  const cached = uid ? read(uid) : null;
  const decision = force ? (cached ? "revalidate" : "fetch") : caRegistryDecide({ uid, cached: cached ?? undefined, now });
  if (decision === "hit" && cached) return cached.gateways;
  try {
    const r = await apiRaw<unknown>(PATH_CLOUD_AGENT_REGISTRY, { headers: decision === "revalidate" && cached ? { "if-none-match": caRegistryEtag(cached.rev) } : {} });
    if (r.status === 304 && cached) {
      write(uid, { ...cached, at: now });
      return cached.gateways;
    }
    const reg = parseCaRegistry(r.data);
    if (!reg) throw new ApiError(502, TXT_BAD);
    write(uid, { ...reg, at: now });
    return reg.gateways;
  } catch (e) {
    if (cached && e instanceof ApiError && (e.status === 0 || e.status >= 500)) return cached.gateways;
    throw e;
  }
}

let pending: Promise<CloudRegistryGateway[]> | null = null;

/** 我的云 Agent 接入 (id, 名字, 地址); force 是用户点了刷新, 带 rev 验一次。同时多处要只发一个请求。 */
export function caRegistry(force = false): Promise<CloudRegistryGateway[]> {
  if (force) return load(true);
  return (pending ??= load(false).finally(() => (pending = null)));
}

// 自己的增删改: 先作废缓存, 下次读到新清单
const dropping =
  <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
  async (...a: A): Promise<R> => {
    try {
      return await f(...a);
    } finally {
      caRegistryDrop();
    }
  };
export const caRegistryAdd = dropping((g: CloudAgentGatewayInput) => caAddGateway(g));
export const caRegistryRename = dropping((id: string, name: string) => caRenameGateway(id, name));
export const caRegistryRemove = dropping((id: string) => caDropGateway(id));
export const caRegistryNotify = dropping((id: string, enabled: boolean) => caNotify(id, enabled));

export type CaGatewayHealth = { ok: boolean; version?: string; error?: string };

/** 管理页的健康: 直探网关公开的 <base>/api/v1/health; 直探不通 (跨域没放行, 网络) 才经 CF 探一次。 */
export async function caGatewayHealth(g: Pick<CloudRegistryGateway, "id" | "base">): Promise<CaGatewayHealth> {
  try {
    const res = await fetch(g.base + CA_GATEWAY_HEALTH_PATH, { signal: AbortSignal.timeout(CLOUD_AGENT_HEALTH_MS) });
    const body = (await res.json().catch(() => ({}))) as { version?: unknown };
    const version = typeof body.version === "string" && body.version ? body.version : undefined;
    return res.ok ? { ok: true, ...(version ? { version } : {}) } : { ok: false, error: `网关回 HTTP ${res.status}` };
  } catch {
    return caHealth(g.id).then(
      (r) => ({ ok: r.ok, ...(r.version ? { version: r.version } : {}) }),
      (e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }),
    );
  }
}
