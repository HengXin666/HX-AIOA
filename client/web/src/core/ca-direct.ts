import {
  ApiFail,
  CLOUD_AGENT_MEDIA_MAX_BYTES,
  CLOUD_AGENT_MEDIA_TIMEOUT_MS,
  CLOUD_AGENT_TIMEOUT_MS,
  CLOUD_AGENT_UPSTREAM_ARTIFACTS,
  cloudMediaTypeOk,
  isCloudMediaRef,
  PATH_CLOUD_AGENT_DIRECT,
  cloudDirectFail,
  cloudDirectOps,
  cloudTimeoutText,
  directRouteCore,
  type CloudAgentDirect,
  type CloudDirectCall,
  type CloudDirectOps,
  type CloudDirectRouteIn,
} from "@hx-aioa/protocol";
import { api, ApiError, authChanged, currentUser, fill } from "./auth";
import { caAdminKey, caAdminKeyDrop } from "./ca-key";
import { caRegistryDrop } from "./ca-registry";

// 主人读写直连网关 (#1737 v2 P2 P3): 经切点 cloud-agent.direct.route 定走哪台网关, 带缓存的管理密钥直调 <base>/api/v1/..., 不经 CF;
// 只有直连连不上 (网关没放行本站跨域, 网络) 才回落旧 CF 代理, 这条接入记住 OFF_MS 内都走代理, 之后再试一次
const OFF_PREFIX = "ca.direct.off.";
const OFF_MS = 60 * 60_000;
const PREFIX = "/api/v1";
const TIMEOUT = "TimeoutError";

/** 直连连不上: 调用方回落代理。 */
export class DirectOff extends Error {}

const uid = () => currentUser()?.id ?? "";
const offKey = (gateway: string) => OFF_PREFIX + gateway;

/** 这条接入直连连不上过, 记的时间还没过。 */
export function directOff(gateway: string, now = Date.now()): boolean {
  try {
    const at = Number(localStorage.getItem(offKey(gateway)) ?? 0);
    return at > 0 && now - at < OFF_MS;
  } catch {
    return false;
  }
}
const markOff = (gateway: string) => {
  try {
    localStorage.setItem(offKey(gateway), String(Date.now()));
  } catch {
    // 存不下就每次再试
  }
};
const markOn = (gateway: string) => {
  try {
    localStorage.removeItem(offKey(gateway));
  } catch {
    // 同上
  }
};

/** 管理密钥 (缓存, 401 才重取); 事件流 (stream.ts) 与读写直连同一把。 */
export const caKey = (gateway: string, force = false): Promise<CloudAgentDirect> => caAdminKey(uid(), gateway, () => api<CloudAgentDirect>(fill(PATH_CLOUD_AGENT_DIRECT, gateway)), force);
export const caKeyDrop = (gateway?: string) => caAdminKeyDrop(uid(), gateway);
authChanged.on((u) => {
  if (!u) void caAdminKeyDrop("");
});

/** 切点 cloud-agent.direct.route 的 core: 主人用管理密钥直连; 记着连不上或拿不到密钥时 null (走旧代理)。 */
export async function directRoute(x: CloudDirectRouteIn): Promise<{ key: CloudAgentDirect; auth: "admin" | "principal" } | null> {
  if (directOff(x.gateway)) return null;
  const key = await caKey(x.gateway).catch(() => null);
  const r = directRouteCore(x, key?.base);
  return r && key ? { key, auth: r.auth } : null;
}

/** 带管理密钥调网关一次: 401 重取密钥再试一次; 连不上抛 DirectOff 并记住; 网关的错误抛 ApiFail (协议的改法据此重放 stale_rev)。 */
function callOf(gateway: string, first: CloudAgentDirect): CloudDirectCall {
  let key = first;
  const once = async (method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> => {
    const timeout = AbortSignal.timeout(CLOUD_AGENT_TIMEOUT_MS);
    try {
      return await fetch(key.base + PREFIX + path, {
        method,
        headers: { Authorization: `Bearer ${key.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        cache: "no-store",
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      if (timeout.aborted || (e instanceof Error && e.name === TIMEOUT)) throw new ApiFail(502, "cloud_agent", cloudTimeoutText(method, path, CLOUD_AGENT_TIMEOUT_MS));
      markOff(gateway);
      throw new DirectOff(e instanceof Error ? e.message : String(e));
    }
  };
  return async (method, path, body, signal) => {
    let res = await once(method, path, body, signal);
    if (res.status === 401) {
      caRegistryDrop(); // 主人密钥失效: 登记清单也作废 (#1737 P1), 下次重取
      key = await caKey(gateway, true);
      res = await once(method, path, body, signal);
    }
    markOn(gateway);
    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok || !parsed || parsed.ok === false) throw cloudDirectFail(res.status, parsed, text);
    return parsed;
  };
}

/** 这条接入的直连操作表; 拿不到路由 (记着连不上, 拿不到密钥) 时 null。 */
export async function directOps(gateway: string, method: string, path: string): Promise<CloudDirectOps | null> {
  const r = await directRoute({ gateway, role: "owner", method, path });
  return r ? cloudDirectOps(callOf(gateway, r.key), { gateway, base: r.key.base }) : null;
}

/**
 * 先直连, 连不上才走旧代理 (P7 删代理前); 网关的错误转成页面认的 ApiError。
 * method / path 只是切点入参 (这一请求是什么), 实际路径由操作表定。
 */
export async function via<T>(gateway: string, method: string, path: string, direct: (ops: CloudDirectOps) => Promise<T>, proxy: () => Promise<T>): Promise<T> {
  const ops = await directOps(gateway, method, path);
  if (!ops) return proxy();
  try {
    return await direct(ops);
  } catch (e) {
    if (e instanceof DirectOff) return proxy();
    if (e instanceof ApiFail) throw new ApiError(e.status, e.message, e.code);
    throw e;
  }
}

/**
 * 附件直取 (#1737 P3): 带管理密钥 GET <base>/api/v1/accounts/{id}/artifacts?ref=, 不经 Hub 代理; 401 重取密钥一次。
 * 类型照代理只收 cloudMediaTypeOk 的 (blob 地址与本站同源, 不放 html / svg), 大小同代理上限;
 * 拿不到路由, 引用不收, 连不上时 null (调用方走 Hub 代理); 网关回错 (404 等) 回 false。
 */
export async function directMedia(gateway: string, accountId: string, ref: string): Promise<Blob | null | false> {
  const r = await directRoute({ gateway, role: "owner", method: "GET", path: CLOUD_AGENT_UPSTREAM_ARTIFACTS });
  if (!r || !isCloudMediaRef(ref, r.key.base)) return null;
  const url = (base: string) => `${base}${PREFIX}${CLOUD_AGENT_UPSTREAM_ARTIFACTS.replace("{accountId}", encodeURIComponent(accountId))}?ref=${encodeURIComponent(ref)}`;
  const get = (k: CloudAgentDirect) => fetch(url(k.base), { headers: { Authorization: `Bearer ${k.token}` }, signal: AbortSignal.timeout(CLOUD_AGENT_MEDIA_TIMEOUT_MS) });
  let res: Response;
  try {
    res = await get(r.key);
    if (res.status === 401) {
      caRegistryDrop();
      res = await get(await caKey(gateway, true));
    }
  } catch (e) {
    if (!(e instanceof Error && e.name === TIMEOUT)) markOff(gateway);
    return null;
  }
  markOn(gateway);
  if (!res.ok || !cloudMediaTypeOk(res.headers.get("content-type") ?? "")) return false;
  const blob = await res.blob();
  return blob.size <= CLOUD_AGENT_MEDIA_MAX_BYTES ? blob : false;
}
