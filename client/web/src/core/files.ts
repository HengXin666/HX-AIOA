import {
  FILE_DEFAULT_MIME,
  PATH_FILE_COMMIT,
  PATH_FILE_LINK,
  PATH_FILES,
  type FileChunkReceipt,
  type FileCommitRequest,
  type FileCreated,
  type FileCreateRequest,
  type FileLink,
  type FileRef,
} from "@hx-aioa/protocol";
import { api, fill } from "./auth";
import { TXT_NETWORK } from "./constants";

// 文件下载地址要带凭证去换 (24 小时有效, 带票据); 换到后图片直接用, 下载开新标签
const links = new Map<string, Promise<string | null>>();
const EARLY_MS = 60_000;

export function fileUrl(id: string): Promise<string | null> {
  let p = links.get(id);
  if (!p) {
    p = api<FileLink>(fill(PATH_FILE_LINK, id))
      .then((r) => {
        if (r?.expires) setTimeout(() => links.delete(id), Math.max(0, r.expires - Date.now() - EARLY_MS));
        return r?.url ?? null;
      })
      .catch(() => {
        links.delete(id);
        return null;
      });
    links.set(id, p);
  }
  return p;
}

/** 按原名存到本机: 取到 blob 后用带 download 的链接触发保存。 */
export async function downloadFile(id: string, name: string): Promise<void> {
  const url = await fileUrl(id);
  if (!url) throw new Error("取不到下载地址");
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) throw new Error("下载失败");
  const blob = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = blob;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(blob), 60_000);
}

// 先同步开一个空白页 (点击当下才不会被拦), 拿到 blob 再导过去; 不让新页拿到 opener
export async function openFile(id: string, name: string): Promise<void> {
  const w = window.open("about:blank", "_blank");
  if (w) w.opener = null;
  const url = await fileUrl(id);
  if (!url) {
    w?.close();
    throw new Error("取不到下载地址");
  }
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) {
    if (w) w.location.href = url;
    return;
  }
  const blob = URL.createObjectURL(await res.blob());
  if (w) w.location.href = blob;
  else {
    const a = document.createElement("a");
    a.href = blob;
    a.download = name;
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(blob), 60_000);
}

export type Progress = (done: number) => void;
const CHUNK_TRIES = 3;
const RETRY_MS = 2_000;
const RETRY_MAX_MS = 60_000;

/** 上传失败: message 是给人看的原因; aborted 表示用户取消。 */
export class UploadError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly retryAfter?: number,
    readonly aborted = false,
  ) {
    super(message);
  }
}

const errorOf = (body: string, status: number): string => {
  try {
    const e = (JSON.parse(body) as { error?: unknown }).error;
    if (typeof e === "string" && e) return e;
  } catch {
    // 不是 JSON 就用状态码
  }
  return status === 413 ? "文件太大, 服务端不收" : `传输失败 (HTTP ${status})`;
};

// fetch 拿不到上传进度, 字节一律走 XHR; 地址带票据, 不带凭证
function put(url: string, body: Blob, mime: string, progress: Progress, signal?: AbortSignal): Promise<string> {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    x.setRequestHeader("content-type", mime);
    x.upload.onprogress = (e) => progress(e.loaded);
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return ok(x.responseText);
      no(new UploadError(errorOf(x.responseText, x.status), x.status, Number(x.getResponseHeader("retry-after")) * 1000 || undefined));
    };
    x.onerror = () => no(new UploadError(TXT_NETWORK));
    x.onabort = () => no(new UploadError("已取消", 0, undefined, true));
    if (signal?.aborted) return no(new UploadError("已取消", 0, undefined, true));
    signal?.addEventListener("abort", () => x.abort(), { once: true });
    x.send(body);
  });
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((r) => (signal?.addEventListener("abort", () => r(), { once: true }), setTimeout(r, ms)));

// 一片最多试 3 次; 429 / 503 按 Retry-After 等, 其他 4xx 直接失败 (同安卓 FileTransfer.putChunk)
async function putChunk(url: string, body: Blob, mime: string, progress: Progress, signal?: AbortSignal): Promise<string> {
  let last: UploadError = new UploadError(TXT_NETWORK);
  for (let i = 0; i < CHUNK_TRIES; i++) {
    try {
      return (JSON.parse(await put(url, body, mime, progress, signal)) as FileChunkReceipt).receipt;
    } catch (e) {
      last = e instanceof UploadError ? e : new UploadError(TXT_NETWORK);
      const busy = last.status === 429 || last.status === 503;
      if (last.aborted || (!busy && last.status >= 400 && last.status < 500)) throw last;
      if (i < CHUNK_TRIES - 1) await sleep(Math.min(last.retryAfter ?? RETRY_MS, RETRY_MAX_MS), signal);
    }
  }
  throw last;
}

// 自己发的文件用本机副本显示与打开, 不用再下载 (同安卓上传后拷进本机缓存)
function keepLocal(ref: FileRef, file: File): FileRef {
  links.set(ref.id, Promise.resolve(URL.createObjectURL(file)));
  return ref;
}

/**
 * 登记并上传 (同安卓 FileTransfer.upload): POST files 带 channel 换上传地址, 字节直接 PUT 过去;
 * 服务端给了 chunks (超过 95 MB, 走 Drive) 就逐片传再提交。大小上限与存哪由服务端按存储设置判断, 登记时就会拒。
 */
export async function upload(file: File, channel: string | undefined, progress: Progress, signal?: AbortSignal): Promise<FileRef> {
  if (!file.size) throw new UploadError("文件是空的");
  const req: FileCreateRequest = { name: file.name || "文件", size: file.size, mime: file.type || FILE_DEFAULT_MIME, ...(channel ? { channel } : {}) };
  const made = await api<FileCreated>(PATH_FILES, { method: "POST", body: JSON.stringify(req), signal }).catch((e: Error) => {
    throw new UploadError(e.message, (e as { status?: number }).status ?? 0, undefined, signal?.aborted);
  });
  const mime = req.mime!;
  if (!made.chunks) {
    await put(made.upload, file, mime, progress, signal);
    return keepLocal(made.file, file);
  }
  const { size, count } = made.chunks;
  const receipts: string[] = [];
  for (let i = 0; i < count; i++) {
    const off = i * size;
    receipts.push(await putChunk(`${made.upload}&i=${i}`, file.slice(off, off + size), mime, (n) => progress(off + n), signal));
  }
  await api(fill(PATH_FILE_COMMIT, made.file.id), { method: "POST", body: JSON.stringify({ receipts } satisfies FileCommitRequest), signal });
  return keepLocal(made.file, file);
}
