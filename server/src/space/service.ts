import {
  CONTEXT_LEVELS,
  CONTEXT_TEXT_MAX,
  FILE_CONTEXT_PATH,
  FILE_COUNT_MAX,
  FILE_HISTORY_MAX,
  FILE_TEXT_MAX,
  filesFact,
  fileKindOf,
  fileScope,
  filesCompose,
  filesSha,
  INHERIT_LEVEL_LABEL,
  normFilePath,
  type ContextLevel,
  type CtxFilesStamp,
  type FileEntry,
  type FileLevel,
  type FilePutReply,
  type FileRevision,
  type FilesTree,
  type FilesWriteAllowIn,
} from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_NO_RESOURCE } from "../constants";
import { revText, saveLayer, sha256, sharedForward } from "../context/service";
import type { ContextRevRecord } from "../context/store";
import type { Core } from "../core";
import { storageOf } from "../files/storage";
import { ApiFail } from "../http";
import { chatPlace } from "../repo/points";
import { filesWriteAllow } from "./points";
import type { SpaceRecord } from "./store";

// 作用域文件 (#2263) 的读写: 层由群的位置定 (项目 > 域 > 群; 工作区层还没有群到单个工作区的映射, 先空着), 正文按文件 id 读;
// context/SKILL.md 就是共享上下文那一层的正文 (ctx_rev 最新一版), 读写都转给共享上下文, 两套接口同一份
export type SpaceActor = Omit<FilesWriteAllowIn, "room" | "level" | "scope" | "path" | "kind">;
export type FileSlot = { level: FileLevel; scope: string };
// sha256("") : 共享上下文清空后的那一版, 树里不列
const EMPTY_SHA = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const MIME_MD = "text/markdown";
const MIME_TEXT = "text/plain";
const ERR_STORAGE = "存储后端没配好, 作用域文件存不了 (群管理 → 存储)";
const ERR_TEXT_GONE = "这一版的正文读不到了";
const ERR_REASON = "改规章 (context/SKILL.md) 要写理由";

const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);
const notFound = () => new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RESOURCE);
const isCtxLevel = (l: FileLevel): l is ContextLevel => (CONTEXT_LEVELS as readonly string[]).includes(l);

/** 群的各层 (远到近); 不在项目里的群只有群层。 */
export function slotsOf(core: Core, room: string): FileSlot[] {
  const at = chatPlace(core, room);
  const ids: [FileLevel, string | undefined][] = [["project", at.project || undefined], ["domain", at.domain], ["room", room]];
  return ids.flatMap(([level, id]) => (id ? [{ level, scope: fileScope(level, id) }] : []));
}

function slotOf(core: Core, room: string, level: FileLevel): FileSlot {
  const s = slotsOf(core, room).find((x) => x.level === level);
  if (!s) throw bad(`本群不在${INHERIT_LEVEL_LABEL[level]}里`);
  return s;
}

const plain = ({ file: _f, deleted: _d, ...e }: SpaceRecord): FileEntry => e;

/** 共享上下文那一层映射成 context/SKILL.md; size 只在要列给人看时读文件表 (戳不要)。 */
function ctxEntry(core: Core, s: FileSlot, sized: boolean): FileEntry | null {
  if (!isCtxLevel(s.level)) return null;
  const h = core.chats.context.head(s.scope);
  if (!h || h.sha === EMPTY_SHA) return null;
  return { level: s.level, scope: s.scope, path: FILE_CONTEXT_PATH, kind: "context", rev: h.rev, sha: h.sha, size: sized ? (core.files.row(h.file)?.size ?? 0) : 0, by: h.by, at: h.at };
}

/** 各层还在的文件 (索引行加共享上下文表头), 不读正文。 */
function entriesOf(core: Core, slots: readonly FileSlot[], sized = false): FileEntry[] {
  const rows = core.chats.space.rows(slots.map((s) => s.scope)).filter((r) => !r.deleted && r.path !== FILE_CONTEXT_PATH);
  return [...rows.map(plain), ...slots.flatMap((s) => ctxEntry(core, s, sized) ?? [])];
}

export const treeSha = (core: Core, room: string): string => filesSha(filesCompose(entriesOf(core, slotsOf(core, room))));

/** 规章 (context/SKILL.md) 以外的作用域文件指纹 (#2350): 转发按它判文件变没变, 规章另有一行; 没有为空。 */
export const ownFilesSha = (core: Core, room: string): string => (room ? filesSha(filesCompose(entriesOf(core, slotsOf(core, room)).filter((e) => e.kind !== "context"))) : "");

/** 作用域文件戳 (触发包与简报带它): 只读索引行与共享上下文表头, 同一次唤醒里都留内存; 群里没有文件为 null。 */
export function filesStamp(core: Core, room: string): CtxFilesStamp | null {
  const sha = room ? treeSha(core, room) : "";
  return sha ? { sha } : null;
}

export function filesPart(core: Core, room: string): { files?: CtxFilesStamp } {
  const files = filesStamp(core, room);
  return files ? { files } : {};
}

/** 派活正文里的事实行 (#2350): 规章一行, 有作用域文件再一行, 只给版本与指纹不带命令; 都没有为空。 */
export function stampsForward(core: Core, room: string): string {
  return [sharedForward(core, room), filesFact(room, undefined, ownFilesSha(core, room) || undefined)].filter(Boolean).join("\n");
}

export async function treeOf(core: Core, room: string, actor: SpaceActor, have: string | null): Promise<FilesTree> {
  const slots = slotsOf(core, room);
  const entries = entriesOf(core, slots);
  const sha = filesSha(filesCompose(entries));
  const layers = slots.map((s) => ({ level: s.level, scope: s.scope, count: entries.filter((e) => e.scope === s.scope).length }));
  if (have !== null && have === sha) return { room, sha, same: true, layers };
  const sized = entriesOf(core, slots, true);
  const verdicts = new Map<string, boolean>();
  for (const e of sized) {
    const k = `${e.level}|${e.kind}`;
    if (!verdicts.has(k)) verdicts.set(k, (await filesWriteAllow(core, { room, level: e.level, scope: e.scope, path: e.path, kind: e.kind, ...actor })).allow);
  }
  return { room, sha, files: filesCompose(sized, (e) => verdicts.get(`${e.level}|${e.kind}`) ?? false), layers };
}

function pathOf(raw: string): string {
  const p = normFilePath(raw);
  if (!p) throw bad("path 不合法: 首段须是 skills/<名>/ memory/ wiki/ 或 context/SKILL.md, 段里只许字母数字中文 . _ -");
  return p;
}

/** 一层的一个文件的正文与版本。 */
export async function rawOf(core: Core, room: string, level: FileLevel, rawPath: string): Promise<{ text: string; sha: string; rev: number }> {
  const path = pathOf(rawPath);
  const slot = slotOf(core, room, level);
  if (path === FILE_CONTEXT_PATH) {
    const h = isCtxLevel(level) ? core.chats.context.head(slot.scope) : null;
    if (!h || h.sha === EMPTY_SHA) throw notFound();
    return { text: await revText(core, h), sha: h.sha, rev: h.rev };
  }
  const r = core.chats.space.one(slot.scope, path);
  if (!r || r.deleted) throw notFound();
  const text = await core.files.text(r.file);
  if (text === null) throw new ApiFail(410, CODE_BAD_REQUEST, ERR_TEXT_GONE);
  return { text, sha: r.sha, rev: r.rev };
}

const ctxRevision = (core: Core, r: ContextRevRecord): FileRevision => ({
  level: r.level,
  scope: r.scope,
  path: FILE_CONTEXT_PATH,
  rev: r.rev,
  sha: r.sha,
  size: core.files.row(r.file)?.size ?? 0,
  by: r.by,
  reason: r.reason,
  at: r.at,
  deleted: r.sha === EMPTY_SHA,
});

export function historyOf(core: Core, room: string, level: FileLevel, rawPath: string): FileRevision[] {
  const path = pathOf(rawPath);
  const slot = slotOf(core, room, level);
  if (path === FILE_CONTEXT_PATH) return isCtxLevel(level) ? core.chats.context.history([slot.scope], FILE_HISTORY_MAX).map((r) => ctxRevision(core, r)) : [];
  return core.chats.space.history(slot.scope, path, FILE_HISTORY_MAX).map(({ file: _f, ...r }) => r);
}

async function allow(core: Core, room: string, slot: FileSlot, path: string, actor: SpaceActor): Promise<void> {
  const v = await filesWriteAllow(core, { room, level: slot.level, scope: slot.scope, path, kind: fileKindOf(path)!, ...actor });
  if (!v.allow) throw new ApiFail(403, CODE_FORBIDDEN, v.reason || "不能写这一层的这个文件");
}

/** context/SKILL.md 的写与删转给共享上下文 (切点 context.write.allow 在里面再判一次, 留 ctx_rev 修订)。 */
async function putContext(core: Core, room: string, slot: FileSlot, text: string, reason: string, actor: SpaceActor): Promise<FilePutReply> {
  if (!isCtxLevel(slot.level)) throw bad("工作区层没有规章");
  if (!reason) throw bad(ERR_REASON);
  if (text.length > CONTEXT_TEXT_MAX) throw bad(`规章最多 ${CONTEXT_TEXT_MAX} 字`);
  const r = await saveLayer(core, room, slot.level, text, reason, actor);
  return { changed: r.changed, entry: ctxEntry(core, slot, true), sha: treeSha(core, room) };
}

const mimeOf = (path: string) => (path.endsWith(".md") ? MIME_MD : MIME_TEXT);

/** 写一层的一个文件: 过切点判权, 正文指纹没变不写 (0 行); 变了正文进存储路由, 索引一行加修订一行。 */
export async function putFile(core: Core, room: string, level: FileLevel, rawPath: string, text: string, reason: string, actor: SpaceActor): Promise<FilePutReply> {
  const path = pathOf(rawPath);
  const slot = slotOf(core, room, level);
  await allow(core, room, slot, path, actor);
  if (path === FILE_CONTEXT_PATH) return putContext(core, room, slot, text, reason, actor);
  const size = new TextEncoder().encode(text).length;
  if (size > FILE_TEXT_MAX) throw bad(`一个文件最多 ${FILE_TEXT_MAX} 字节`);
  const cur = core.chats.space.one(slot.scope, path);
  const sha = await sha256(text);
  if (cur && !cur.deleted && cur.sha === sha) return { changed: false, entry: plain(cur), sha: treeSha(core, room) };
  if ((!cur || cur.deleted) && core.chats.space.count(slot.scope) >= FILE_COUNT_MAX) throw bad(`一层最多 ${FILE_COUNT_MAX} 个文件`);
  const ref = await core.files.save(slot.scope, path.split("/").pop()!, text, mimeOf(path), actor.actor.id, storageOf(await core.config.settings()));
  if (!ref) throw new ApiFail(503, CODE_BAD_REQUEST, ERR_STORAGE);
  core.chats.space.keepFile(ref.id);
  const rec = core.chats.space.put({ level, scope: slot.scope, path, rev: (cur?.rev ?? 0) + 1, sha, size, file: ref.id, by: actor.actor, reason, at: Date.now(), deleted: false });
  return { changed: true, entry: plain(rec), sha: treeSha(core, room) };
}

/** 删一层的一个文件: 留一版 deleted 的修订, 正文不删 (历史还能看); 本来就没有的不写。 */
export async function deleteFile(core: Core, room: string, level: FileLevel, rawPath: string, reason: string, actor: SpaceActor): Promise<FilePutReply> {
  const path = pathOf(rawPath);
  const slot = slotOf(core, room, level);
  await allow(core, room, slot, path, actor);
  if (path === FILE_CONTEXT_PATH) {
    const r = await putContext(core, room, slot, "", reason, actor);
    return { ...r, entry: null };
  }
  const cur = core.chats.space.one(slot.scope, path);
  if (!cur || cur.deleted) return { changed: false, entry: null, sha: treeSha(core, room) };
  core.chats.space.put({ level, scope: slot.scope, path, rev: cur.rev + 1, sha: "", size: 0, file: cur.file, by: actor.actor, reason, at: Date.now(), deleted: true });
  return { changed: true, entry: null, sha: treeSha(core, room) };
}
