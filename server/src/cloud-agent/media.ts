import { CLOUD_AGENT_CODE, CLOUD_AGENT_MEDIA_MAX_BYTES, CLOUD_AGENT_MEDIA_TIMEOUT_MS, CLOUD_AGENT_REPLY_IMAGE_MAX_BYTES, CLOUD_AGENT_UPSTREAM_ARTIFACTS, PATH_CLOUD_AGENT_MEDIA, QUERY_CLOUD_AGENT_MEDIA_ACCOUNT, QUERY_CLOUD_AGENT_MEDIA_REF, cloudMediaTypeOk, ctxSourceId, FILE_ID_PREFIX, isCloudMediaRef, underCloudBase, type CloudMedia, type FileRef, type MsgCardPart } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { storageOf } from "../files/storage";
import { ApiFail } from "../http";
import { mediaKey } from "./render";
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

const HTTPS = /^https:\/\//i;
// 定死的文件 id 取摘要前 8 字节, 与随机 id 同长
const KEPT_ID_BYTES = 8;
// 同一附件地址在本群只存一个文件 (#1367): 文件 id 按 (群, 地址) 定死, 回调重发, 盯梢重启, 实例回收后重建都按 id 找回, 不靠内存记
async function keptId(room: string, url: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${room}\n${url}`)));
  return FILE_ID_PREFIX + [...h.slice(0, KEPT_ID_BYTES)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export type MediaSvc = Pick<CloudAgentService, "direct" | "fetch">;

// 取不到但值得再取 (上游还在生成时附件接口回 404, 连不上, 超时, 5xx); 类型不对与超限是定局, 返回 null
export const MEDIA_RETRY = "retry" as const;
type Got = { bytes: Uint8Array; mime: string } | null | typeof MEDIA_RETRY;
const FINAL_STATUS = new Set([400, 413, 415]);

/** 附件字节: Hub 代理地址经这条接入的代理取, 别处的 https 直链直接取; 类型不对, 超过上限 (图片 10 MB, 文件 20 MB) 返回 null, 暂时取不到 (404, 连不上, 超时, 5xx) 返回 MEDIA_RETRY。 */
async function mediaBytes(svc: MediaSvc, gateway: string, m: CloudMedia): Promise<Got> {
  try {
    return await mediaOnce(svc, gateway, m);
  } catch (e) {
    console.warn("云 Agent 回复附件取不到:", e instanceof Error ? e.message : e);
    return e instanceof ApiFail && FINAL_STATUS.has(e.status) ? null : MEDIA_RETRY;
  }
}

async function mediaOnce(svc: MediaSvc, gateway: string, m: CloudMedia): Promise<Got> {
  const url = m.url ?? "";
  const proxy = `${PATH_CLOUD_AGENT_MEDIA.replace("{id}", encodeURIComponent(gateway))}?`;
  let res: Response;
  if (url.startsWith(proxy)) {
    const q = new URLSearchParams(url.slice(proxy.length));
    res = await proxyMedia(svc as CloudAgentService, gateway, q.get(QUERY_CLOUD_AGENT_MEDIA_ACCOUNT) ?? "", q.get(QUERY_CLOUD_AGENT_MEDIA_REF) ?? "");
  } else if (HTTPS.test(url)) res = await svc.fetch(url, { signal: AbortSignal.timeout(CLOUD_AGENT_MEDIA_TIMEOUT_MS) });
  else return null;
  const mime = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const max = m.kind === "image" || IMAGE.test(mime) ? CLOUD_AGENT_REPLY_IMAGE_MAX_BYTES : CLOUD_AGENT_MEDIA_MAX_BYTES;
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    console.warn("云 Agent 回复附件取不到: 上游返回", res.status);
    return MEDIA_RETRY;
  }
  if (!cloudMediaTypeOk(mime) || Number(res.headers.get("content-length") ?? 0) > max) {
    await res.body.cancel();
    return null;
  }
  const bytes = new Uint8Array(await new Response(capped(res.body, max)).arrayBuffer());
  return { bytes, mime };
}

/** 一条附件存进本群的 AIOA 文件; 同一地址存过且还在就复用; 存不了返回 null, 暂时取不到或存不进返回 MEDIA_RETRY。 */
async function keepOne(svc: MediaSvc, core: Core, gateway: string, room: string, by: string, m: CloudMedia): Promise<FileRef | null | typeof MEDIA_RETRY> {
  const id = await keptId(room, m.url ?? "");
  const hit = core.files.ref(id);
  if (hit) return hit;
  const got = await mediaBytes(svc, gateway, m);
  if (got === MEDIA_RETRY) return got;
  if (!got || !core.files.enabled) return null;
  const name = (m.name || (m.kind === "image" ? "图片" : "文件")).replace(/\//g, "_");
  const ref = await core.files.save(room, name, got.bytes, got.mime, by, storageOf(await core.config.settings()), id).catch((e: unknown) => (console.warn("云 Agent 回复附件存不了:", e instanceof Error ? e.message : e), null));
  return ref ?? MEDIA_RETRY;
}

export type KeptMedia = { id: string; file?: FileRef; retry?: true };

/** 回合卡的附件 (#687) 经代理取字节存成本群文件 (进群相册), 每个给回来源键 (render.mediaKey) 与存好的文件; 超限或类型不对的没有 file (卡上写取不到), 暂时取不到的带 retry (盯梢留着占位再取)。同一键只存一次。 */
export async function keepTurnMedia(svc: MediaSvc, core: Core, gateway: string, mid: string, media: CloudMedia[]): Promise<KeptMedia[]> {
  const row = core.ctx?.store.bridgeByMid(gateway, mid);
  const out: KeptMedia[] = [];
  for (const m of media) {
    const id = mediaKey(m);
    if (out.some((x) => x.id === id)) continue;
    const file = row && m.url ? await keepOne(svc, core, gateway, row.room, ctxSourceId(row.gid), m) : null;
    out.push(file === MEDIA_RETRY ? { id, retry: true } : { id, ...(file ? { file } : {}) });
  }
  return out;
}

/** 部件里的附件占位按存好的结果填上文件 (没存成的去掉 wait, 还要再取的留着 wait), 先填好再上卡, 后续回复不必再改一次卡。 */
export function fillMedia(parts: MsgCardPart[], kept: KeptMedia[]): MsgCardPart[] {
  const by = new Map(kept.map((k) => [k.id, k]));
  return parts.map((p) => {
    if (p.type !== "media") return p;
    return {
      ...p,
      media: p.media.map((m) => {
        const k = m.id ? by.get(m.id) : undefined;
        const file = k?.file;
        const { kind, name, id } = m;
        return { kind, ...(name ? { name } : {}), ...(id ? { id } : {}), ...(file ? { file, mime: file.mime, size: file.size } : {}), ...(k?.retry ? { wait: true } : {}) };
      }),
    };
  });
}
