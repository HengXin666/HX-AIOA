import { fnv32 } from "./agent-face";
import { API_V1 } from "./constants";
import type { InheritLevel } from "./inherit";
import type { RoomRole } from "./room";
import type { CtxPerm } from "./ctx";

// 作用域文件 (#2263, 接 共享上下文 #2127 #2172 #2191): 跟着 域 / 项目 / 群 / 工作区 走的一棵文件树, 放 Agent 之间交接要用的东西:
// skill, 记忆, wiki 文档, 约束规章 (原 共享上下文/SKILL.md 就是 context/SKILL.md 这一个文件)。替代 "群文件" 页: 聊天附件另列。
// 合成按 inherit.ts 层序 (远 → 近: 项目, 域, 群, 工作区), 同路径近的层覆盖远的层; 正文存主人的存储路由 (R2 / 网盘, FileStore), DO 只记索引行。
// Agent 收活时按戳 (files.sha) 自动同步到本地目录 (CLI), skill 写明去哪读, 怎么写回。

export const FILE_LEVELS = ["project", "domain", "room", "workspace"] as const satisfies readonly InheritLevel[];
export type FileLevel = (typeof FILE_LEVELS)[number];
export const isFileLevel = (v: unknown): v is FileLevel => (FILE_LEVELS as readonly unknown[]).includes(v);

// 种类只由路径首段决定: skills/<名>/... 一个 skill 一个目录 (SKILL.md 必有); memory/*.md 记忆; wiki/**.md 文档与交接; context/SKILL.md 约束规章
export const FILE_KINDS = ["skill", "memory", "wiki", "context"] as const;
export type FileKind = (typeof FILE_KINDS)[number];
export const FILE_KIND_DIR: Record<FileKind, string> = { skill: "skills", memory: "memory", wiki: "wiki", context: "context" };
export const FILE_KIND_LABEL: Record<FileKind, string> = { skill: "Skill", memory: "记忆", wiki: "文档", context: "规章" };
export const FILE_CONTEXT_PATH = "context/SKILL.md";

export const FILE_TEXT_MAX = 256_000; // 一个文件正文上限 (字节)
export const FILE_PATH_MAX = 200;
export const FILE_COUNT_MAX = 500; // 一层最多文件数
export const FILE_REASON_MAX = 200;
export const FILE_HISTORY_MAX = 30;

/** 路径校验并归一: 只许 a-z0-9 中文 . _ - / 段, 不许 .. 与空段, 首段须是种类目录; 返回 null 表示不合法。 */
export function normFilePath(p: string): string | null {
  const s = p.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!s || s.length > FILE_PATH_MAX) return null;
  const segs = s.split("/");
  if (segs.some((x) => !x || x === "." || x === ".." || !/^[\p{L}\p{N}._-]+$/u.test(x))) return null;
  return fileKindOf(s) ? s : null;
}

export function fileKindOf(path: string): FileKind | null {
  const head = path.split("/")[0];
  const kind = (Object.entries(FILE_KIND_DIR) as [FileKind, string][]).find(([, d]) => d === head)?.[0] ?? null;
  if (kind === "skill" && path.split("/").length < 3) return null; // skills/<名>/<文件>
  if (kind === "context" && path !== FILE_CONTEXT_PATH) return null;
  return kind;
}

export type FileUser = { id: string; name: string };
// 一层里的一个文件的当前版: scope 是 "project:<id>" / "domain:<id>" / "room:<群>" / "workspace:<id>"; deleted 的不列
export type FileEntry = { level: FileLevel; scope: string; path: string; kind: FileKind; rev: number; sha: string; size: number; by: FileUser; at: number };
// 合成后的一项: 生效版来自哪层; shadowed 是被它盖住的远层; editable 是看的人能不能改生效那层的这个文件
export type FileResolved = FileEntry & { shadowed: FileLevel[]; editable: boolean };
export type FileRevision = { level: FileLevel; scope: string; path: string; rev: number; sha: string; size: number; by: FileUser; reason: string; at: number; deleted: boolean };

/** 合成: 同路径取最近的层, 按路径排序。 */
export function filesCompose(entries: readonly FileEntry[], editable: (e: FileEntry) => boolean = () => false): FileResolved[] {
  const rank = (l: FileLevel) => FILE_LEVELS.indexOf(l);
  const out = new Map<string, FileResolved>();
  for (const e of [...entries].sort((a, b) => rank(a.level) - rank(b.level))) {
    const cur = out.get(e.path);
    out.set(e.path, { ...e, shadowed: cur ? [...cur.shadowed, cur.level] : [], editable: editable(e) });
  }
  return [...out.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** 合成树的指纹: 只由 (路径, 层, 版本, 正文指纹) 定; 没有文件时为空串。触发包与简报带它, CLI 没变就不同步。 */
export function filesSha(resolved: readonly Pick<FileEntry, "path" | "level" | "rev" | "sha">[]): string {
  if (!resolved.length) return "";
  return fnv32([...resolved].sort((a, b) => a.path.localeCompare(b.path)).map((f) => `${f.path}@${f.level}.${f.rev}.${f.sha}`).join("|")).toString(16).padStart(8, "0");
}

export const fileScope = (level: FileLevel, id: string): string => `${level}:${id}`;

// GET /chats/{群}/space (账号) 与 GET /ctx/space?room=&have= (外接令牌): 合成树; have 等于 sha 时 same 为真且不带 files
export type FilesTree = { room: string; sha: string; same?: boolean; files?: FileResolved[]; layers: { level: FileLevel; scope: string; count: number }[] };
// GET .../files/raw?level=&path= : 一个文件的正文 (纯文本), 头 X-File-Sha / X-File-Rev
// PUT .../files {level, path, text, reason}: 写一层的一个文件, 没变不写; DELETE .../files?level=&path=&reason=
export type FilePutReq = { level: FileLevel; path: string; text: string; reason: string };
export type FilePutReply = { changed: boolean; entry: FileEntry | null; sha: string };
// GET .../files/history?level=&path=
export type FileHistoryReply = { history: FileRevision[] };

// 路径用 space: /chats/{群}/files 与 /ctx/files 已是聊天附件 (files.ts)
export const PATH_CHAT_SPACE = `${API_V1}/chats/{channel}/space`;
export const PATH_CHAT_SPACE_RAW = `${API_V1}/chats/{channel}/space/raw`;
export const PATH_CHAT_SPACE_HISTORY = `${API_V1}/chats/{channel}/space/history`;
export const PATH_CTX_SPACE = `${API_V1}/ctx/space`;
export const PATH_CTX_SPACE_RAW = `${API_V1}/ctx/space/raw`;
export const PATH_CTX_SPACE_HISTORY = `${API_V1}/ctx/space/history`;

// 切点: 谁能写哪层的哪个路径 (core: 群层成员可写, 外接令牌可写本群 memory/ wiki/, 有 skills 权限再可写 skills/ (#2313), 域 / 项目层只有主人; context/ 沿用 context.write.allow 的判断)
// perms: 外接令牌的权限 (via 为 ctx 时有), 账号门没有
export const POINT_FILES_WRITE_ALLOW = "files.write.allow";
export type FilesWriteAllowIn = { room: string; level: FileLevel; scope: string; path: string; kind: FileKind; actor: FileUser; role: RoomRole | null; owner: boolean; via: "user" | "ctx"; perms?: CtxPerm[] };
export type FilesWriteAllowOut = { allow: boolean; reason?: string };
// 界面: 沿用群信息 "群文件" 的切点 ui.chat.info.files (files.ts), 页面改成作用域文件为主, 聊天附件作一个分栏

// 触发包与简报带的戳: 只有指纹 (同 CtxSharedStamp 的思路), CLI 本地缓存的 sha 不同才拉树
export type CtxFilesStamp = { sha: string };
// CLI 同步落盘的默认目录 (相对 Agent 的工作目录): 合成树原样铺开; skills/ 另链到 .claude/skills/ 让 Claude Code 等直接认
export const FILES_LOCAL_DIR = ".hx-aioa/files";
