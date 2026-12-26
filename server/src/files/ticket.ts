import { FILE_QUERY_EXPIRES, FILE_QUERY_TICKET, type FileStoreKind, PATH_FILE_CHUNK, PATH_FILE_DATA } from "@hx-aioa/protocol";
import { hmac, safeEqual } from "../auth";
import type { Env } from "../env";

export type TicketVerb = "up" | "dl";

// 票据只认 Worker 与 Hub 都有的密钥; 上传票据还绑定登记的大小, 防止拿一张票塞更大的文件;
// 上传到 Drive 的票据另带后端 (签进去, 改不了), R2 票据的签名内容与以前一样
const secretOf = (env: Env) => env.TOKEN_SECRET || env.AUTH_TOKEN;
const QUERY_STORE = "b";
const QUERY_META = "m";
const text = (verb: TicketVerb, id: string, exp: number, size: number, store: FileStoreKind, m = "") =>
  `file:${verb}:${id}:${exp}:${size}${store === "r2" ? "" : `:${store}`}${m ? `:m:${m}` : ""}`;

/** 上传登记的元数据 (#1893): 签进上传票据, 传完时 Worker 原样交回 Hub 一条 INSERT 建行, 登记时不写库。 */
export type UpMeta = { grp: string; name: string; mime: string; by: string };
const b64u = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
const packMeta = (m: UpMeta) => b64u(JSON.stringify([m.grp, m.name, m.mime, m.by]));
function unpackMeta(m: string): UpMeta | null {
  try {
    const [grp, name, mime, by] = JSON.parse(unb64u(m)) as unknown[];
    return [grp, name, mime, by].every((x) => typeof x === "string") ? { grp, name, mime, by } as UpMeta : null;
  } catch {
    return null;
  }
}

/** 带票据的字节地址 (相对路径), Worker 凭它直接读写 R2。 */
export async function ticketPath(env: Env, verb: TicketVerb, id: string, exp: number, size: number, store: FileStoreKind = "r2", meta?: UpMeta): Promise<string> {
  const m = verb === "up" && meta ? packMeta(meta) : "";
  const sig = await hmac(secretOf(env), text(verb, id, exp, size, store, m));
  const q = new URLSearchParams({ [FILE_QUERY_TICKET]: sig, [FILE_QUERY_EXPIRES]: String(exp) });
  if (verb === "up") q.set("s", String(size));
  if (m) q.set(QUERY_META, m);
  if (store !== "r2") q.set(QUERY_STORE, store);
  return `${PATH_FILE_DATA.replace("{id}", encodeURIComponent(id))}?${q}`;
}

const QUERY_DRIVE = "d";
const chunkText = (id: string, exp: number, size: number, drive: string) => `file:ck:${id}:${exp}:${size}:${drive}`;

/**
 * 分片上传地址 (相对路径, 客户端再加 &i=<序号>)。Drive 的上传票据签进去一起带着, Worker 收到分片直接转给 Drive, 不唤醒 DO。
 * 序号不签: 每片的长度和归属由 Drive 的票据校验, 回执也由 Drive 签发。
 */
export async function chunkPath(env: Env, id: string, exp: number, size: number, drive: string): Promise<string> {
  const sig = await hmac(secretOf(env), chunkText(id, exp, size, drive));
  const q = new URLSearchParams({ [FILE_QUERY_TICKET]: sig, [FILE_QUERY_EXPIRES]: String(exp), s: String(size), [QUERY_DRIVE]: drive });
  return `${PATH_FILE_CHUNK.replace("{id}", encodeURIComponent(id))}?${q}`;
}

/** 校验分片票据, 返回 Drive 的上传票据; 无效返回 null。 */
export async function checkChunk(env: Env, id: string, url: URL, now = Date.now()): Promise<string | null> {
  const sig = url.searchParams.get(FILE_QUERY_TICKET) ?? "";
  const exp = Number(url.searchParams.get(FILE_QUERY_EXPIRES));
  const size = Number(url.searchParams.get("s"));
  const drive = url.searchParams.get(QUERY_DRIVE) ?? "";
  if (!sig || !drive || !Number.isFinite(exp) || exp < now || !Number.isFinite(size)) return null;
  return safeEqual(sig, await hmac(secretOf(env), chunkText(id, exp, size, drive))) ? drive : null;
}

/** 校验票据; 返回登记的大小 (下载票据为 0), 后端与签进去的登记元数据 (旧票据没有), 无效返回 null。 */
export async function checkTicket(env: Env, verb: TicketVerb, id: string, url: URL, now = Date.now()): Promise<{ size: number; store: FileStoreKind; meta?: UpMeta } | null> {
  const sig = url.searchParams.get(FILE_QUERY_TICKET) ?? "";
  const exp = Number(url.searchParams.get(FILE_QUERY_EXPIRES));
  const size = verb === "up" ? Number(url.searchParams.get("s")) : 0;
  const store: FileStoreKind = url.searchParams.get(QUERY_STORE) === "cfd" ? "cfd" : "r2";
  const m = verb === "up" ? (url.searchParams.get(QUERY_META) ?? "") : "";
  if (!sig || !Number.isFinite(exp) || exp < now || !Number.isFinite(size)) return null;
  if (!safeEqual(sig, await hmac(secretOf(env), text(verb, id, exp, size, store, m)))) return null;
  const meta = m ? unpackMeta(m) : null;
  if (m && !meta) return null;
  return meta ? { size, store, meta } : { size, store };
}
