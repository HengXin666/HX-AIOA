import { CLOUD_AGENT_CODE, CLOUD_AGENT_MEDIA_MAX_BYTES, CLOUD_AGENT_MEDIA_TIMEOUT_MS, CLOUD_AGENT_REPLY_IMAGE_MAX_BYTES, CLOUD_AGENT_UPSTREAM_ARTIFACTS, PATH_CLOUD_AGENT_MEDIA, QUERY_CLOUD_AGENT_MEDIA_ACCOUNT, QUERY_CLOUD_AGENT_MEDIA_REF, cloudMediaTypeOk, ctxSourceId, isCloudMediaRef, underCloudBase, type CloudMedia, type CloudMessage, type FileRef } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { storageOf } from "../files/storage";
import { ApiFail } from "../http";
import { mediaText, saidText } from "./render";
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

// 一回合几条回复并成一条时的分隔: 空一行, 像连着发的几段
export const TURN_SEP = "\n\n";
const HTTPS = /^https:\/\//i;
// 同一附件地址在本群存过就复用那个文件 (回调重发, 盯梢重启), 只记最近这么多个
const KEPT_MAX = 256;
const kept = new Map<string, string>();
type MediaSvc = Pick<CloudAgentService, "direct" | "fetch">;

/** 附件字节: Hub 代理地址经这条接入的代理取, 别处的 https 直链直接取; 类型不对, 超过上限 (图片 10 MB, 文件 20 MB) 或取不到返回 null。 */
async function mediaBytes(svc: MediaSvc, gateway: string, m: CloudMedia): Promise<{ bytes: Uint8Array; mime: string } | null> {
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
  if (!res.ok || !res.body || !cloudMediaTypeOk(mime) || Number(res.headers.get("content-length") ?? 0) > max) {
    await res.body?.cancel();
    return null;
  }
  const bytes = new Uint8Array(await new Response(capped(res.body, max)).arrayBuffer());
  return { bytes, mime };
}

/** 一条附件存进本群的 AIOA 文件; 同一地址存过且还在就复用; 存不了返回 null。 */
async function keepOne(svc: MediaSvc, core: Core, gateway: string, room: string, by: string, m: CloudMedia): Promise<FileRef | null> {
  const key = `${room}\n${m.url ?? ""}`;
  const old = kept.get(key);
  const hit = old ? core.files.ref(old) : null;
  if (hit) return hit;
  const got = await mediaBytes(svc, gateway, m).catch((e: unknown) => (console.warn("云 Agent 回复附件取不到:", e instanceof Error ? e.message : e), null));
  if (!got || !core.files.enabled) return null;
  const name = (m.name || (m.kind === "image" ? "图片" : "文件")).replace(/\//g, "_");
  const ref = await core.files.save(room, name, got.bytes, got.mime, by, storageOf(await core.config.settings())).catch((e: unknown) => (console.warn("云 Agent 回复附件存不了:", e instanceof Error ? e.message : e), null));
  if (!ref) return null;
  kept.set(key, ref.id);
  if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!);
  return ref;
}

/** 一回合几条回复的正文 (按顺序并成一条) 与要存的附件 (同一附件只算一次); 不取字节, 回调里只做这一步, 免得超过网关回调的 10 秒超时。 */
export function turnBody(list: CloudMessage[]): { text: string; media: CloudMedia[] } {
  const seen = new Set<string>();
  const media = list.flatMap((x) => x.media ?? []).filter((m) => {
    const key = m.url || `${m.kind}:${m.name ?? ""}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
  return { text: list.map(saidText).filter(Boolean).join(TURN_SEP), media };
}

/** 附件经代理取字节存成本群文件 (群里成图片 / 文件消息, 进群相册); 取不到, 超限或存不了的给 "[图片] 名字" 占位。对不上桥接记录时全给占位。 */
export async function keepMedia(svc: MediaSvc, core: Core, gateway: string, mid: string, media: CloudMedia[]): Promise<{ files: FileRef[]; marks: string[] }> {
  const row = core.ctx?.store.bridgeByMid(gateway, mid);
  const files: FileRef[] = [];
  const marks: string[] = [];
  for (const m of media) {
    const ref = row && m.url ? await keepOne(svc, core, gateway, row.room, ctxSourceId(row.gid), m) : null;
    if (ref) files.push(ref);
    else marks.push(mediaText([m]));
  }
  return { files, marks };
}

/** 桥接盯梢取到的一条回复发回群前 (#696): 正文加附件, 附件存成本群文件, 存不了的占位接在正文后。 */
export async function replyParts(svc: MediaSvc, core: Core, gateway: string, mid: string, list: CloudMessage[]): Promise<{ text: string; files: FileRef[] }> {
  const body = turnBody(list);
  const kept = await keepMedia(svc, core, gateway, mid, body.media);
  return { text: [body.text, ...kept.marks].filter(Boolean).join("\n"), files: kept.files };
}
