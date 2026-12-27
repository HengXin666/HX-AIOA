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
// @ 转给云 Agent 时随消息带的图片 (#691): 网关发消息接口的 media 字段, 只收 image/*, 上限与 BotArk 一致
export const CLOUD_AGENT_SEND_MEDIA_MAX_BYTES = 10 * 1024 * 1024;
export const CLOUD_AGENT_SEND_MEDIA_MAX_COUNT = 9;
export type CloudAgentSendMedia = { name: string; mimeType: string; data: string };
// 桥接回复里的附件存成群文件消息时的上限: 图片同上 10 MB, 其它文件用代理上限 20 MB
export const CLOUD_AGENT_REPLY_IMAGE_MAX_BYTES = CLOUD_AGENT_SEND_MEDIA_MAX_BYTES;
// 能回传的类型: 不放 html / svg / xml / js, 免得在 Hub 同源下被当页面执行
const MEDIA_TYPES =
  /^(image\/(png|jpeg|gif|webp|avif|bmp|heic|heif)|audio\/[\w.+-]+|video\/[\w.+-]+|text\/(plain|csv|markdown)|application\/(pdf|zip|octet-stream|msword|vnd\.ms-[\w.+-]+|vnd\.openxmlformats-officedocument\.[\w.+-]+))$/i;
const ABS = /^https?:\/\//i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
// 上游认得的 Hark 内部引用
const INTERNAL = /^(harkatt|harkfile):\/\/./i;
const BAD_CHARS = /[\u0000-\u001f\u007f\\]/;

// 上游没给类型时按扩展名认图片; Hark 的 /api/files/<会话>/artifact?key=... 文件名藏在 key 里, 路径末段只是 "artifact"
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|heic|heif)$/i;
const PLACEHOLDER_NAME = /^artifact$/i;

export type CloudMediaAt = { gateway: string; accountId?: string; base?: string };

/** 媒体类型 (忽略参数) 能否经代理回传。 */
export const cloudMediaTypeOk = (mime: string): boolean => MEDIA_TYPES.test(mime.split(";")[0]!.trim());

/** Hub 代理地址: 相对 Hub, 要带 AIOA 自己的凭据 (Bearer) 去取。 */
export const isCloudMediaHubUrl = (url: string): boolean => url.startsWith("/") && !url.startsWith("//");

export const cloudMediaProxyUrl = (gateway: string, accountId: string, ref: string): string =>
  `${PATH_CLOUD_AGENT_MEDIA.replace("{id}", encodeURIComponent(gateway))}?${QUERY_CLOUD_AGENT_MEDIA_ACCOUNT}=${encodeURIComponent(accountId)}&${QUERY_CLOUD_AGENT_MEDIA_REF}=${encodeURIComponent(ref)}`;

/** Hub 代理地址拆回 {gateway, accountId, ref} (主人直取附件用, #1737 P3); 不是代理地址 null。 */
export function parseCloudMediaProxyUrl(url: string): { gateway: string; accountId: string; ref: string } | null {
  const [head, tail] = PATH_CLOUD_AGENT_MEDIA.split("{id}");
  if (!url.startsWith(head!)) return null;
  let u: URL;
  try {
    u = new URL(url, "http://hub.invalid");
  } catch {
    return null;
  }
  const rest = u.pathname.slice(head!.length);
  if (!rest.endsWith(tail!)) return null;
  const gateway = decodeURIComponent(rest.slice(0, rest.length - tail!.length));
  const accountId = u.searchParams.get(QUERY_CLOUD_AGENT_MEDIA_ACCOUNT) ?? "";
  const ref = u.searchParams.get(QUERY_CLOUD_AGENT_MEDIA_REF) ?? "";
  return gateway && !gateway.includes("/") && accountId && ref ? { gateway, accountId, ref } : null;
}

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

const lastSeg = (s: string): string => {
  const seg = s.split("/").pop() ?? "";
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
};

/** 引用里的文件名: 有 key 参数取它的末段 (Hark 的 artifact?key=), 否则取路径末段。 */
export function cloudMediaRefName(ref: string): string {
  if (!ref) return "";
  let u: URL;
  try {
    u = new URL(ref, "http://ref.invalid");
  } catch {
    return "";
  }
  return lastSeg(u.searchParams.get("key") ?? "") || lastSeg(u.pathname);
}

/** 显示名: 上游给的名字 (name / filename) 都是占位 ("artifact") 或没给时, 用引用里的文件名 (refs 按优先级排)。 */
export function cloudMediaName(names: string[], refs: string[]): string {
  const real = (n: string) => n && !PLACEHOLDER_NAME.test(n);
  return names.find(real) || refs.map(cloudMediaRefName).find(real) || names.find(Boolean) || "";
}

/** 是不是图片: kind 说是, 类型是 image/*, 或名字 / 引用带图片扩展名, 任一成立就算 (上游常把没类型的截图标成 file)。 */
export function cloudMediaIsImage(kind: unknown, mime: string, names: string[]): boolean {
  if (kind === "image" || /^image\//i.test(mime)) return true;
  return names.some((n) => IMAGE_EXT.test(n) || IMAGE_EXT.test(cloudMediaRefName(n)));
}
