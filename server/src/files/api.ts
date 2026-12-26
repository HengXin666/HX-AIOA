import {
  FILE_DEFAULT_MIME,
  FILE_LINK_TTL_MS,
  FILE_CHUNK_TTL_MS,
  FILE_MAX_BYTES,
  FILE_NAME_MAX,
  FILE_QUERY_DIRECT,
  FILE_UPLOAD_TTL_MS,
  type FileCreated,
  type FileLink,
  type FileRef,
  PATH_FILE,
  PATH_FILE_COMMIT,
  PATH_FILE_LINK,
  PATH_FILES,
  PATH_FILES_MIGRATE,
  PATH_CTX_FILES,
  PATH_CTX_FILE_COMMIT,
  POINT_FILE_UPLOAD,
  POINT_FILE_READ,
  CTX_FILE_Q_SEQ,
  type CtxFileLink,
  PATH_CTX_FILE,
  ctxSourceId,
  type Scope,
} from "@hx-aioa/protocol";
import { canRead } from "../api-chats";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_FORBIDDEN, GET, MEMO_GROUP, POST } from "../constants";
import { type Core, type Principal, type ReqCtx, ROOM, type Route, route } from "../core";
import { errCtxPermMissing } from "../ctx/constants";
import { aop } from "../aop/run";
import { guardedReader, noteRead, roomDenied } from "../ctx/read";
import type { CtxReq } from "../ctx/route";
import { topicReach } from "../ctx/topic-scope";
import { CtxReader } from "../ctx/view";
import { ApiFail, fail, json, readJson } from "../http";
import { authorOf, mustSee, rank, roleIn } from "../room-access";
import { groupOf } from "../store";
import { DriveError } from "./drive";
import type { FileRow } from "./store";
import { storageOf } from "./storage";
import { chunkPath, ticketPath } from "./ticket";

const SEND_SCOPE: Scope = "messages:send";
const MIME_RE = /^[\w.+-]+\/[\w.+-]+$/;
const CODE_UNAVAILABLE = "files_unavailable";
const CODE_QUOTA = "quota";
const STATUS_QUOTA = 507;
const ERR_FILE_GONE = "文件不存在或已删除";
const ERR_FILE_NOT_IN_MSG = "这条消息读不到或不带这个文件";
const FILE_HANDLE = "file:";
const SEQ_RE = /^\d+$/;
// 执行记录里写读了什么 (#723)
const WHAT_FILE = "取文件";

/** 上传者: 人按账号 id, Agent / 脚本按 key。 */
function uploaderOf(core: Core, who: Principal): string {
  return authorOf(core, who) ?? (who.owner ? "owner" : `key:${who.key.id}`);
}

/** 能往哪个群传: 主人是它看得到的群 (默认备忘); 成员只能传自己所在的群; Agent 只能传自己的群。 */
function uploadGroup(core: Core, who: Principal, channel: string | undefined): string {
  if (who.owner) {
    mustSee(core, who, channel || MEMO_GROUP);
    return channel || MEMO_GROUP;
  }
  if (who.member) {
    if (channel && roleIn(core, who, channel)) return channel;
    throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  }
  const home = who.key.channels[0];
  if (who.key.scopes.includes(SEND_SCOPE) && home && (!channel || channel === home)) return home;
  throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
}

/** 发消息时把附件 id 换成引用: 必须已传完, 且是发送者能读的群里的文件 (readable 判别的群)。 */
export function attachRef(core: Core, id: unknown, readable: (grp: string) => boolean): FileRef | string | undefined {
  if (id === undefined || id === null || id === "") return undefined;
  if (typeof id !== "string") return "file 应为文件 id";
  const row = core.files.row(id);
  if (!row?.done) return "文件不存在或还没传完";
  if (!readable(row.grp)) return ERR_FORBIDDEN;
  return { id: row.id, name: row.name, size: row.size, mime: row.mime };
}

export const attachFile = (core: Core, who: Principal, id: unknown, channel: string | undefined) =>
  attachRef(core, id, (grp) => grp === (channel || MEMO_GROUP) || canRead(core, who, grp));

function mustEnabled(core: Core): void {
  if (!core.files.enabled) throw new ApiFail(503, CODE_UNAVAILABLE, "服务端还没绑定 R2 文件桶, 也没接入 HX-CF-Drive");
}

type FileMeta = { name: string; size: number; mime: string };

/** 登记请求里的文件名, 大小, mime; 不合法回 400。 */
function metaOf(b: Record<string, unknown> | undefined): FileMeta | Response {
  const name = typeof b?.name === "string" ? b.name.trim().slice(0, FILE_NAME_MAX) : "";
  const size = typeof b?.size === "number" ? Math.floor(b.size) : -1;
  const mime = typeof b?.mime === "string" && MIME_RE.test(b.mime) ? b.mime.toLowerCase() : FILE_DEFAULT_MIME;
  if (!name || name.includes("/")) return fail(400, "需要文件名 (不含 /)", CODE_BAD_REQUEST);
  // 走 Drive 不设单文件上限 (主人要求); 走 R2 的 95 MB 上限由 pick() 判断
  if (size < 0 || !Number.isSafeInteger(size)) return fail(400, "需要文件大小", CODE_BAD_REQUEST);
  return { name, size, mime };
}

async function create(c: ReqCtx): Promise<Response> {
  mustEnabled(c.core);
  const b = (await readJson(c.req)) as Record<string, unknown> | undefined;
  const meta = metaOf(b);
  if (meta instanceof Response) return meta;
  const grp = uploadGroup(c.core, c.who, typeof b?.channel === "string" ? b.channel : undefined);
  return register(c.core, grp, uploaderOf(c.core, c.who), meta);
}

/** 按存储路由选后端并登记, 回上传地址; 群与上传者由调用方判好。 */
async function register(core: Core, grp: string, by: string, { name, size, mime }: FileMeta): Promise<Response> {
  const store = core.files.pick(size, storageOf(await core.config.settings()));
  if (Array.isArray(store)) {
    const [status, msg] = store;
    return fail(status, msg, status === STATUS_QUOTA ? CODE_QUOTA : status === 503 ? CODE_UNAVAILABLE : CODE_BAD_REQUEST);
  }
  if (size > FILE_MAX_BYTES) return chunked(core, grp, by, { name, size, mime });
  // 登记不写库 (#1893): 元数据签进上传票据, 传完时一条 INSERT 建好传完的行
  const file: FileRef = { id: core.files.reserve(size, store), name, size, mime };
  const expires = Date.now() + FILE_UPLOAD_TTL_MS;
  let upload = await ticketPath(core.env, "up", file.id, expires, size, store, { grp, name, mime, by });
  // Drive 里的文件名带上原名, 方便在 Drive 后台认; 不签名, 只影响显示
  if (store === "cfd") upload += `&n=${encodeURIComponent(name)}`;
  return json({ file, upload, expires } satisfies FileCreated);
}

/** 超过单次请求上限的文件 (只会是 cfd): 向 Drive 申请分片票据, 一条 INSERT 带票据登记, 客户端按片传, 最后提交。 */
async function chunked(core: Core, grp: string, by: string, { name, size, mime }: FileMeta): Promise<Response> {
  try {
    const t = await core.files.createChunked(grp, name, size, mime, by);
    const expires = Date.now() + FILE_CHUNK_TTL_MS;
    const upload = await chunkPath(core.env, t.file.id, expires, size, t.ticket);
    return json({ file: t.file, upload, expires, chunks: { size: t.chunkSize, count: t.chunkCount } } satisfies FileCreated);
  } catch (e) {
    return driveFail(e);
  }
}

function driveFail(e: unknown): Response {
  if (!(e instanceof DriveError)) return fail(503, (e as Error).message, CODE_UNAVAILABLE);
  const res = fail(e.status === 429 || e.status === 503 ? e.status : e.status === 400 ? 400 : 502, e.message, CODE_UNAVAILABLE);
  if (e.retryAfter) res.headers.set("retry-after", e.retryAfter);
  return res;
}

/** 分片上传完成: 上传者 (或主人) 交全部回执。 */
const commit = (c: ReqCtx) => commitAs(c, (by) => c.who.owner || by === uploaderOf(c.core, c.who));

async function commitAs(c: { core: Core; req: Request; params: string[] }, mine: (by: string) => boolean): Promise<Response> {
  const row = c.core.files.row(decodeURIComponent(c.params[0] ?? ""));
  if (!row || row.done) return fail(404, "文件不存在, 已删除或已经提交", CODE_NOT_FOUND);
  if (!mine(row.by)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  const b = (await readJson(c.req)) as Record<string, unknown> | undefined;
  const receipts = b?.receipts;
  if (!Array.isArray(receipts) || !receipts.length || !receipts.every((x) => typeof x === "string")) return fail(400, "需要 receipts (字符串数组)");
  try {
    const ref = await c.core.files.commit(row.id, receipts as string[]);
    return ref ? json({ file: ref }) : fail(410, "文件已被删除", CODE_NOT_FOUND);
  } catch (e) {
    return driveFail(e);
  }
}

async function link(c: ReqCtx): Promise<Response> {
  mustEnabled(c.core);
  const row = c.core.files.row(decodeURIComponent(c.params[0] ?? ""));
  if (!row?.done) return fail(404, ERR_FILE_GONE, CODE_NOT_FOUND);
  if (!canRead(c.core, c.who, row.grp)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  // TG 直连只给主人, 且要主人在存储设置里开了 direct; 其他情况忽略这个参数, 照常给直链
  const direct = c.url.searchParams.get(FILE_QUERY_DIRECT) === "1" && c.who.owner && !!row.ext && storageOf(await c.core.config.settings()).direct;
  return signed(c.core, row, direct, (l) => l);
}

/** 换短时地址: cfd 由 Drive 签, r2 是带下载票据的相对路径; 记一次下载 (冷迁移看它)。 */
async function signed<T>(core: Core, row: FileRow, direct: boolean, shape: (l: FileLink) => T): Promise<Response> {
  core.files.touch(row.id);
  if (row.store === "cfd") {
    try {
      const l = (await core.files.driveLink(row)) as FileLink;
      if (direct && row.ext) l.direct = await core.files.manifest(row.ext);
      return json(shape(l));
    } catch (e) {
      if (e instanceof DriveError) return fail(e.status === 404 ? 404 : 502, e.message, e.status === 404 ? CODE_NOT_FOUND : CODE_UNAVAILABLE);
      return fail(503, (e as Error).message, CODE_UNAVAILABLE);
    }
  }
  const expires = Date.now() + FILE_LINK_TTL_MS;
  const url = `${await ticketPath(core.env, "dl", row.id, expires, 0)}&n=${encodeURIComponent(row.name)}`;
  return json(shape({ url, expires }));
}

async function remove(c: ReqCtx): Promise<Response> {
  const row = c.core.files.row(decodeURIComponent(c.params[0] ?? ""));
  if (!row) return fail(404, "文件不存在", CODE_NOT_FOUND);
  mustSee(c.core, c.who, row.grp);
  const admin = !c.who.owner && !!c.who.member && rank(roleIn(c.core, c.who, row.grp) ?? "member") >= rank("admin");
  if (!c.who.owner && !admin && row.by !== uploaderOf(c.core, c.who)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  await c.core.files.remove(row.id);
  return json({ ok: true });
}

/** 迁移任务 (主人): POST { to } 开始, GET 状态, DELETE 停止。 */
async function migrate(c: ReqCtx): Promise<Response> {
  if (!c.who.owner) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  const m = c.core.migrator;
  if (c.req.method === GET) return json({ job: await m.status() });
  if (c.req.method === DELETE) return json({ job: await m.stop() });
  const b = (await readJson(c.req)) as Record<string, unknown> | undefined;
  if (b?.to !== "r2" && b?.to !== "cfd") return fail(400, "to 只能是 r2 或 cfd");
  const r = await m.start(b.to, false, storageOf(await c.core.config.settings()));
  return typeof r === "string" ? fail(409, r) : json({ job: r });
}

/** 切点 agent.file.upload 的 core: 原样放行。 */
export const uploadCore = async (): Promise<{ skip?: boolean; reason?: string }> => ({});

// 外接令牌版 (#1033 片3): 要 send 权限, 群在令牌范围里 (同 ctx send); 上传者记为它的机器人身份 ctx:<令牌 id>, 只有它能提交分片
async function ctxCreate(c: CtxReq): Promise<Response> {
  const { core, grant: g } = c;
  if (!g.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("send"));
  mustEnabled(core);
  const b = (await readJson(c.req)) as Record<string, unknown> | undefined;
  const room = typeof b?.room === "string" ? b.room : "";
  if (!room) return fail(400, "room 必填", CODE_BAD_REQUEST);
  if (!new CtxReader(core, g, undefined, await topicReach(core, g)).sees(room)) throw roomDenied();
  const meta = metaOf(b);
  if (meta instanceof Response) return meta;
  const out = await aop.run(core, POINT_FILE_UPLOAD, { grant: g, room, ...meta }, uploadCore);
  if (out.skip) return fail(403, out.reason || ERR_FORBIDDEN, CODE_FORBIDDEN);
  return register(core, room, ctxSourceId(g.id), meta);
}

/** 切点 agent.file.read 的 core: 原样放行。 */
export const readCore = async (): Promise<{ skip?: boolean; reason?: string }> => ({});

/** 带文件的那条消息: 读得到 (同 ctx thread) 且附件是文件 (给了 id 时就是它), 否则 404; 群读不到 403。 */
async function carrier(rd: CtxReader, seq: number, id?: string): Promise<{ room: string; id: string }> {
  const ev = Number.isSafeInteger(seq) && seq > 0 ? await rd.core.store.bySeq(seq) : null;
  const room = ev ? groupOf(ev) : null;
  if (room && !rd.sees(room)) throw roomDenied();
  const handle = ev && room ? (await rd.msg(ev))?.attach?.handle : undefined;
  if (!room || !handle?.startsWith(FILE_HANDLE) || (id && handle !== `${FILE_HANDLE}${id}`)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_FILE_NOT_IN_MSG);
  return { room, id: handle.slice(FILE_HANDLE.length) };
}

// 外接令牌取文件 (#1047): {id} 是文件 id 或消息 seq (纯数字, 一次请求取到那条消息的文件); 要 read 权限, 群读得到 (有 seq 按消息, 否则按文件所在的群), 过切点后回短时地址, 字节不经 Worker 转
async function ctxLink(c: CtxReq): Promise<Response> {
  const { core, grant: g } = c;
  if (!g.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  mustEnabled(core);
  const key = decodeURIComponent(c.params[0] ?? "");
  const raw = SEQ_RE.test(key) ? key : c.url.searchParams.get(CTX_FILE_Q_SEQ);
  const seq = raw === null ? undefined : Number(raw);
  const rd = await guardedReader(c);
  const at = seq === undefined ? null : await carrier(rd, seq, SEQ_RE.test(key) ? undefined : key);
  const row = core.files.row(at?.id ?? key);
  if (!row?.done) return fail(404, ERR_FILE_GONE, CODE_NOT_FOUND);
  const room = at?.room ?? row.grp;
  if (!at && (!rd.sees(room) || rd.topicsOnly)) throw roomDenied();
  noteRead(rd, room, WHAT_FILE);
  const file: FileRef = { id: row.id, name: row.name, size: row.size, mime: row.mime };
  const out = await aop.run(core, POINT_FILE_READ, { grant: g, room, file, ...(seq !== undefined ? { seq } : {}) }, readCore);
  if (out.skip) return fail(403, out.reason || ERR_FORBIDDEN, CODE_FORBIDDEN);
  return signed(core, row, false, (l) => ({ url: l.url, expires: l.expires, name: row.name, mime: row.mime, size: row.size }) satisfies CtxFileLink);
}

export const CTX_FILE_ROUTES: { method: string; path: string; op: string; run: (c: CtxReq) => Promise<Response> }[] = [
  { method: POST, path: PATH_CTX_FILES, op: "msg.send", run: ctxCreate },
  { method: POST, path: PATH_CTX_FILE_COMMIT, op: "msg.send", run: (c) => commitAs(c, (by) => by === ctxSourceId(c.grant.id)) },
  { method: GET, path: PATH_CTX_FILE, op: "read.file", run: ctxLink },
];

export const FILE_ROUTES: Route[] = [
  // 放在 /files/{id} 前面, 免得 migrate 被当成文件 id
  route(GET, PATH_FILES_MIGRATE, ROOM, migrate),
  route(POST, PATH_FILES_MIGRATE, ROOM, migrate),
  route(DELETE, PATH_FILES_MIGRATE, ROOM, migrate),
  route(POST, PATH_FILES, ROOM, create),
  route(GET, PATH_FILES, ROOM, async (c) => (c.who.owner ? json(c.core.files.usage(storageOf(await c.core.config.settings()))) : fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN))),
  route(GET, PATH_FILE_LINK, ROOM, link),
  route(POST, PATH_FILE_COMMIT, ROOM, commit),
  route(DELETE, PATH_FILE, ROOM, remove),
];
