import { API_V1 } from "./constants";

// 云 Agent 附件代理: 上游附件多是 Hark 内部引用 (harkatt:// / harkfile://) 或相对路径, 要带接入令牌才能取, <img> 带不上;
// 改写成 Hub 代理地址 (以 "/" 开头, 要带 AIOA 登录凭据), 服务端带令牌转给上游 GET <base>/api/v1/accounts/{accountId}/artifacts?ref=
export const PATH_CLOUD_AGENT_MEDIA = `${API_V1}/cloud-agent/gateways/{id}/media`;
export const QUERY_CLOUD_AGENT_MEDIA_REF = "ref";
export const QUERY_CLOUD_AGENT_MEDIA_ACCOUNT = "accountId";
// 上游的附件接口, 相对 <base>/api/v1
export const CLOUD_AGENT_UPSTREAM_ARTIFACTS = "/accounts/{accountId}/artifacts";
export const CLOUD_AGENT_MEDIA_MAX_BYTES = 20 * 1024 * 1024;
export const CLOUD_AGENT_MEDIA_REF_MAX = 1024;
export const CLOUD_AGENT_MEDIA_TIMEOUT_MS = 60_000;
// 能回传的类型: 不放 html / svg / xml / js, 免得在 Hub 同源下被当页面执行
const MEDIA_TYPES =
  /^(image\/(png|jpeg|gif|webp|avif|bmp|heic|heif)|audio\/[\w.+-]+|video\/[\w.+-]+|text\/(plain|csv|markdown)|application\/(pdf|zip|octet-stream|msword|vnd\.ms-[\w.+-]+|vnd\.openxmlformats-officedocument\.[\w.+-]+))$/i;
const ABS = /^https?:\/\//i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
// 上游认得的 Hark 内部引用
const INTERNAL = /^(harkatt|harkfile):\/\/./i;
const BAD_CHARS = /[\u0000-\u001f\u007f\\]/;

export type CloudMediaAt = { gateway: string; accountId?: string; base?: string };

/** 媒体类型 (忽略参数) 能否经代理回传。 */
export const cloudMediaTypeOk = (mime: string): boolean => MEDIA_TYPES.test(mime.split(";")[0]!.trim());

/** Hub 代理地址: 相对 Hub, 要带 AIOA 自己的凭据 (Bearer) 去取。 */
export const isCloudMediaHubUrl = (url: string): boolean => url.startsWith("/") && !url.startsWith("//");

export const cloudMediaProxyUrl = (gateway: string, accountId: string, ref: string): string =>
  `${PATH_CLOUD_AGENT_MEDIA.replace("{id}", encodeURIComponent(gateway))}?${QUERY_CLOUD_AGENT_MEDIA_ACCOUNT}=${encodeURIComponent(accountId)}&${QUERY_CLOUD_AGENT_MEDIA_REF}=${encodeURIComponent(ref)}`;

/** u 是否是 base 这台云端下的地址: 同 origin, 不带账号, 路径落在 base 的前缀里。 */
export function underCloudBase(u: string, base: string): boolean {
  let a: URL;
  let b: URL;
  try {
    a = new URL(u);
    b = new URL(base);
  } catch {
    return false;
  }
  const prefix = b.pathname.replace(/\/+$/, "");
  return a.origin === b.origin && !a.username && !a.password && (prefix === "" || a.pathname === prefix || a.pathname.startsWith(`${prefix}/`));
}

/** 能交给上游附件接口的引用: Hark 内部引用, 相对路径, 或这台云端的地址; 别的站与别的协议不收 (防 SSRF)。 */
export function isCloudMediaRef(ref: string, base: string): boolean {
  if (!ref || ref.length > CLOUD_AGENT_MEDIA_REF_MAX || BAD_CHARS.test(ref) || ref.startsWith("//")) return false;
  if (INTERNAL.test(ref)) return true;
  if (ABS.test(ref)) return underCloudBase(ref, base);
  return !SCHEME.test(ref);
}

/** 消息里的一个上游引用怎么给客户端: 别处的 http(s) (含签名地址) 原样直链, 内部引用 / 相对路径 / 同 base 的地址走代理, 其余没有地址。 */
export function cloudMediaLink(ref: string, at?: CloudMediaAt): { url: string } | { proxy: string } | null {
  if (!ref || ref.startsWith("//")) return null;
  if (ABS.test(ref)) return at?.base && underCloudBase(ref, at.base) ? { proxy: ref } : { url: ref };
  if (INTERNAL.test(ref)) return { proxy: ref };
  return SCHEME.test(ref) ? null : { proxy: ref };
}
