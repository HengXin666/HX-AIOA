// 发文件 (#1033 片3): 逐个登记 -> PUT 字节 (服务端给了 chunks 就按片传再提交) -> 带文件 id 发一条; 大小上限与存哪由服务端定, 这里不写死
import { closeSync, openSync, readSync, readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";
import { ApiError, USER_AGENT, call, enc } from "./http.mjs";

// 只有附件的消息的正文, 与 Web / 安卓的 FILE_TEXT_PREFIX 同
export const FILE_TEXT_PREFIX = "[文件] ";
const OCTET = "application/octet-stream";
const CHUNK_TRIES = 3;
const RETRY_MS = 2000;
const RETRY_MAX_MS = 30_000;
// 单次 PUT 的超时: 30 秒起, 按 256 KB/s 的慢网络给足
const PUT_BASE_MS = 30_000;
const PUT_BYTES_PER_MS = 256;
const SNIFF_BYTES = 12;

const MIME = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", ico: "image/x-icon", avif: "image/avif", heic: "image/heic", tif: "image/tiff", tiff: "image/tiff",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", flac: "audio/flac", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska",
  pdf: "application/pdf", zip: "application/zip", gz: "application/gzip", tar: "application/x-tar", "7z": "application/x-7z-compressed", json: "application/json", apk: "application/vnd.android.package-archive",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain", log: "text/plain", md: "text/markdown", csv: "text/csv", html: "text/html", htm: "text/html", xml: "text/xml", yaml: "text/yaml", yml: "text/yaml", js: "text/javascript", mjs: "text/javascript", ts: "text/plain", py: "text/x-python",
};
// 没有扩展名或不认识时看文件头
const MAGIC = [
  [[0x89, 0x50, 0x4e, 0x47], "image/png"],
  [[0xff, 0xd8, 0xff], "image/jpeg"],
  [[0x47, 0x49, 0x46, 0x38], "image/gif"],
  [[0x25, 0x50, 0x44, 0x46], "application/pdf"],
  [[0x50, 0x4b, 0x03, 0x04], "application/zip"],
];

/** 按扩展名判 mime, 认不出再看文件头 (head 是开头几个字节), 都不行是 application/octet-stream。 */
export function mimeOf(path, head = Buffer.alloc(0)) {
  const ext = extname(path).slice(1).toLowerCase();
  if (MIME[ext]) return MIME[ext];
  const hit = MAGIC.find(([sig]) => sig.every((b, i) => head[i] === b));
  if (hit) return hit[1];
  if (head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return OCTET;
}

function headOf(path) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(SNIFF_BYTES);
    return buf.subarray(0, readSync(fd, buf, 0, SNIFF_BYTES, 0));
  } finally {
    closeSync(fd);
  }
}

/** 本地先查: 不存在, 不是文件, 空文件当场报错, 不发请求。 */
export function localFile(path) {
  let st;
  try {
    st = statSync(path);
  } catch {
    throw new ApiError(0, "文件不存在");
  }
  if (!st.isFile()) throw new ApiError(0, "不是文件");
  if (!st.size) throw new ApiError(0, "文件是空的");
  return { path, name: basename(path), size: st.size, mime: mimeOf(path, headOf(path)) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function put(server, url, body, mime) {
  const res = await fetch(server + url, {
    method: "PUT",
    headers: { "Content-Type": mime, "User-Agent": USER_AGENT },
    body,
    signal: AbortSignal.timeout(PUT_BASE_MS + Math.ceil(body.length / PUT_BYTES_PER_MS)),
  }).catch((e) => {
    throw new ApiError(0, `上传断开: ${e.message}`, { network: true });
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text.slice(0, 300) };
  }
  if (!res.ok) throw new ApiError(res.status, `${res.status} ${data.error ?? res.statusText}`, { ...data, retryAfter: Number(res.headers.get("retry-after")) * 1000 || 0 });
  return data;
}

// 一片最多试 3 次; 429 / 503 / 断网按 Retry-After 等, 其他 4xx 直接失败 (同 Web putChunk)
async function putChunk(server, url, body, mime) {
  for (let i = 0; ; i++) {
    try {
      return (await put(server, url, body, mime)).receipt;
    } catch (e) {
      const busy = e.status === 0 || e.status === 429 || e.status === 503 || e.status >= 500;
      if (!busy || i >= CHUNK_TRIES - 1) throw e;
      await sleep(Math.min(e.data?.retryAfter || RETRY_MS, RETRY_MAX_MS));
    }
  }
}

function slice(path, off, len) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(len);
    return buf.subarray(0, readSync(fd, buf, 0, len, off));
  } finally {
    closeSync(fd);
  }
}

/** 传一个文件, 回 FileRef; where 是登记时带的群 ({ room } 或 { channel }), paths 是 { create, commit } 两个接口。 */
export async function uploadFile(cfg, paths, where, f) {
  const made = await call(cfg, "POST", paths.create, { name: f.name, size: f.size, mime: f.mime, ...where }, { retry5xx: false });
  if (!made.chunks) {
    await put(cfg.server, made.upload, readFileSync(f.path), f.mime);
    return made.file;
  }
  const { size, count } = made.chunks;
  const receipts = [];
  for (let i = 0; i < count; i++) receipts.push(await putChunk(cfg.server, `${made.upload}&i=${i}`, slice(f.path, i * size, size), f.mime));
  return (await call(cfg, "POST", paths.commit.replace("{id}", enc(made.file.id)), { receipts })).file;
}

/**
 * 发文本加文件: 每个文件一条消息, 正文给了就跟第一个传成的文件走, 其余正文是 "[文件] 名字"; 一个文件失败只记下它, 其余照发;
 * 文件全失败时正文单独发出, 不丢。post(text, fileId?) 发一条, 第 i 条 (从 0 起) 由调用方决定带哪些附加字段。
 */
export async function sendWithFiles({ files, text, upload, post }) {
  const sent = [];
  const failed = [];
  let textLeft = text;
  for (const path of files) {
    let ref;
    try {
      ref = await upload(localFile(path));
    } catch (e) {
      failed.push({ path, error: e.message });
      continue;
    }
    const body = textLeft || FILE_TEXT_PREFIX + ref.name;
    try {
      sent.push({ path, file: ref, ...(await post(body, ref.id, sent.length)) });
      textLeft = "";
    } catch (e) {
      failed.push({ path, file: ref, error: e.message });
    }
  }
  if (textLeft) sent.push({ ...(await post(textLeft, undefined, sent.length)) });
  return { sent, failed };
}

/** 逐文件的失败行 (stderr), 有失败时退出码 1。 */
export function reportFailed(failed) {
  for (const f of failed) process.stderr.write(`文件没发出去 ${f.path}: ${f.error}\n`);
  return failed.length ? 1 : undefined;
}
