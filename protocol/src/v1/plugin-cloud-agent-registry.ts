import { PATH_CLOUD_AGENT } from "./plugin-cloud-agent";

// 网关登记清单 (#1737 P1): CF 只回答 "我有哪些网关", 不带令牌, 不探健康; 客户端缓存 24 小时, 过期带 rev 验一次
export const PATH_CLOUD_AGENT_REGISTRY = `${PATH_CLOUD_AGENT}/registry`;
export const CA_REGISTRY_TTL_S = 86_400;
export const CA_REGISTRY_TTL_MS = CA_REGISTRY_TTL_S * 1000;
// Web localStorage 与安卓本机偏好的键前缀, 后接账号 id
export const CA_REGISTRY_STORAGE_PREFIX = "ca.registry.";
// 网关自己的健康接口 (公开), 客户端直探 <base> + 它
export const CA_GATEWAY_HEALTH_PATH = "/api/v1/health";

// 现在只有自己接入的 (owner); 共享给我的 (shared) 等 P5
export type CloudRegistryRole = "owner";
export type CloudRegistryGateway = { id: string; name: string; base: string; role: CloudRegistryRole; notify?: boolean };
export type CloudAgentRegistry = { rev: string; ttl: number; gateways: CloudRegistryGateway[] };
/** 本机缓存的一份: at 是最近一次从服务端拿到或验过 (304) 的时刻。 */
export type CachedCloudRegistry = CloudAgentRegistry & { at: number };
export type CloudRegistryCacheDecision = "hit" | "revalidate" | "fetch";

/** ETag 与 If-None-Match 的写法 (弱校验, 同服务端 etagged)。 */
export const caRegistryEtag = (rev: string): string => `W/"${rev}"`;
export const caRegistryKey = (uid: string): string => CA_REGISTRY_STORAGE_PREFIX + uid;

/** 切点 cloud-agent.registry.cache 的 core: 没缓存去取, TTL 内命中 (零请求), 过期带 rev 验。 */
export function caRegistryDecide(x: { uid: string; cached?: { rev: string; at: number; ttl?: number }; now: number }): CloudRegistryCacheDecision {
  if (!x.uid || !x.cached?.rev) return "fetch";
  const ttl = (x.cached.ttl ?? CA_REGISTRY_TTL_S) * 1000;
  const age = x.now - x.cached.at;
  return age >= 0 && age < ttl ? "hit" : "revalidate";
}

/** rev 是清单内容的摘要 (FNV-1a 32 位): 接入增删改名, 提醒开关变了它就变, 不另记计数行。 */
export function caRegistryRev(gateways: CloudRegistryGateway[]): string {
  let h = 0x811c9dc5;
  const text = JSON.stringify(gateways.map((g) => [g.id, g.name, g.base, g.role, g.notify === true]));
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

const ROLES: readonly string[] = ["owner"];
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** 解析服务端回包或本机缓存; 形状不对返回 null (当作没缓存)。 */
export function parseCaRegistry(raw: unknown): CloudAgentRegistry | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (!str(o.rev) || !Array.isArray(o.gateways)) return null;
  const gateways: CloudRegistryGateway[] = [];
  for (const g of o.gateways as unknown[]) {
    const r = (typeof g === "object" && g !== null ? g : {}) as Record<string, unknown>;
    if (!str(r.id) || !str(r.base) || !ROLES.includes(str(r.role))) continue;
    gateways.push({ id: str(r.id), name: str(r.name) || str(r.id), base: str(r.base), role: str(r.role) as CloudRegistryRole, ...(r.notify === true ? { notify: true } : {}) });
  }
  return { rev: str(o.rev), ttl: typeof o.ttl === "number" && o.ttl > 0 ? o.ttl : CA_REGISTRY_TTL_S, gateways };
}
