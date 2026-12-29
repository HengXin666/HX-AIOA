import { ApiFail } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CONTENT_TYPE_JSON, ERR_BAD_JSON, HEADER_CONTENT_TYPE } from "./constants";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-GitHub-Event, X-Hub-Signature-256, X-Aioa-Drive, X-Aioa-Boot, If-None-Match",
};

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON, ...CORS_HEADERS },
  });
}

export function fail(status: number, text: string, code = CODE_BAD_REQUEST, extra: Record<string, unknown> = {}): Response {
  return json({ error: text, code, ...extra }, status);
}

export function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function clampInt(raw: string | null, fallback: number, max: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(n, max);
}

const HEADER_ETAG = "ETag";
const HEADER_IF_NONE_MATCH = "If-None-Match";

/** 回包内容的短指纹 (FNV-1a), 做 ETag 用。 */
export const bodyHash = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
};

/** 带弱 ETag 的响应: 没变时 304, 不必算 body。 */
export function etagged(req: Request, tag: string, body: () => unknown): Response {
  const etag = `W/"${tag}"`;
  if (req.headers.get(HEADER_IF_NONE_MATCH) === etag) return new Response(null, { status: 304, headers: { [HEADER_ETAG]: etag } });
  const res = json(body());
  res.headers.set(HEADER_ETAG, etag);
  return res;
}

/** 同 etagged, body 要读群消息存储 (异步) 时用。 */
export async function etaggedAsync(req: Request, tag: string, body: () => Promise<unknown>): Promise<Response> {
  if (req.headers.get(HEADER_IF_NONE_MATCH) === `W/"${tag}"`) return etagged(req, tag, () => null);
  const b = await body();
  return etagged(req, tag, () => b);
}

export async function readJson(req: Request): Promise<unknown> {
  return req.json().catch(() => undefined);
}

export const badJson = () => fail(400, ERR_BAD_JSON);

// 业务层抛出的可预期错误, 由路由统一转成 HTTP 响应或 err 帧; 定义在协议 (客户端直连与协议里的归一函数同用)
export { ApiFail };

/** 路径参数解码; 编码不合法时按 400 拒绝。 */
export function pathParam(params: string[], i: number): string {
  try {
    return decodeURIComponent(params[i] ?? "");
  } catch {
    throw new ApiFail(400, CODE_BAD_REQUEST, "路径参数编码不合法");
  }
}
