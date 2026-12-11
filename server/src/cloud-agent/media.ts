import { CLOUD_AGENT_CODE, CLOUD_AGENT_MEDIA_MAX_BYTES, CLOUD_AGENT_MEDIA_TIMEOUT_MS, CLOUD_AGENT_UPSTREAM_ARTIFACTS, cloudMediaTypeOk, isCloudMediaRef, underCloudBase } from "@hx-aioa/protocol";
import { ApiFail } from "../http";
import type { CloudAgentService } from "./service";

// 上游可能跳到对象存储的签名地址; 跳到别处时不带令牌, 且只跟 https
const MAX_HOPS = 2;
const IMAGE = /^image\//i;
const MB = 1024 * 1024;
const API = "/api/v1";

const failOf = (status: number, text: string) => new ApiFail(status, CLOUD_AGENT_CODE, text);

/** 超过上限就中断的透传流 (上游没给或谎报 Content-Length 时兜住)。 */
function capped(body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  let seen = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) {
        seen += chunk.byteLength;
        if (seen > max) ctl.error(new Error("附件超过大小上限"));
        else ctl.enqueue(chunk);
      },
    }),
  );
}

async function hop(svc: CloudAgentService, url: string, token: string | null): Promise<Response> {
  try {
    return await svc.fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      redirect: "manual",
      signal: AbortSignal.timeout(CLOUD_AGENT_MEDIA_TIMEOUT_MS),
    });
  } catch (e) {
    throw failOf(502, `连不上云端: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** 附件代理: 带这条接入的令牌转给上游附件接口, 限类型与大小后流回; ref 只收 Hark 内部引用, 相对路径或这台云端的地址。 */
export async function proxyMedia(svc: CloudAgentService, id: string, accountId: string, ref: string): Promise<Response> {
  const { base, token } = await svc.direct(id);
  if (!isCloudMediaRef(ref, base)) throw failOf(400, "ref 只能是云端附件引用, 相对路径或这台云端的地址");
  let url = `${base}${API}${CLOUD_AGENT_UPSTREAM_ARTIFACTS.replace("{accountId}", encodeURIComponent(accountId))}?ref=${encodeURIComponent(ref)}`;
  let res = await hop(svc, url, token);
  for (let n = 0; n < MAX_HOPS && res.status >= 300 && res.status < 400; n++) {
    const loc = res.headers.get("location");
    const next = loc ? new URL(loc, url) : null;
    const ours = next ? underCloudBase(next.href, base) : false;
    if (!next || (!ours && next.protocol !== "https:")) throw failOf(502, "云端跳转到了不支持的地址");
    url = next.href;
    res = await hop(svc, url, ours ? token : null);
  }
  // 云端还没有附件接口或没有这个文件: 客户端照旧显示 "云端暂未提供下载"
  if (res.status === 404) throw failOf(404, "云端暂未提供下载");
  if (!res.ok || !res.body) throw failOf(502, `云端附件接口返回 ${res.status}`);
  const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (!cloudMediaTypeOk(type)) {
    await res.body.cancel();
    throw failOf(415, `不支持的附件类型: ${type || "未知"}`);
  }
  const len = Number(res.headers.get("content-length") ?? NaN);
  if (len > CLOUD_AGENT_MEDIA_MAX_BYTES) {
    await res.body.cancel();
    throw failOf(413, `附件超过 ${CLOUD_AGENT_MEDIA_MAX_BYTES / MB} MB, 请到云端查看`);
  }
  const headers = new Headers({
    "Content-Type": type,
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Content-Disposition": IMAGE.test(type) ? "inline" : "attachment",
  });
  if (Number.isFinite(len) && len >= 0) headers.set("Content-Length", String(len));
  return new Response(capped(res.body, CLOUD_AGENT_MEDIA_MAX_BYTES), { status: 200, headers });
}
