// 终端文件侧边栏 (#126): fs_* 帧走同一条探针连接, 挂在一个已接上的终端会话 (sid) 上, 鉴权与终端完全相同。
// 请求由客户端发起, 带自己生成的 id; 探针用 fs_res 回结果。传输分块 (原始字节 FS_CHUNK, base64 后不超过 TERM_MAX_DATA),
// 收方每块回 fs_ack {off: 已收字节}, 发方未确认不超过 FS_WINDOW 块; 断线后客户端用新的 id 带 off 重发 fs_read / fs_write 续传。
import { TERM_MAX_DATA, isSeq } from "./term";

export const FS_FRAME_PREFIX = "fs_";
export const FS_CHUNK = 32 * 1024;
export const FS_WINDOW = 8;
export const FS_MAX_ENTRIES = 5000;
export const FS_PART_SUFFIX = ".hxpart";
const MAX_SID = 64;
const MAX_ID = 64;
const MAX_PATH = 4096;
const MAX_ERR = 200;
const MAX_NAME = 255;

// 目录项: n 名字, d 是目录 (含指向目录的链接), l 是符号链接, s 字节数, m 修改时间 (毫秒)
export type FsEntry = { n: string; d?: true; l?: true; s: number; m: number };
export type FsStat = { d?: true; l?: true; s: number; m: number };

type Req = { sid: string; id: string };
// path 为空: shell 当前目录 (取不到时为 home); "~" 开头按 home 展开; 相对路径按 shell 当前目录
export type FsListFrame = Req & { t: "fs_list"; path?: string };
export type FsStatFrame = Req & { t: "fs_stat"; path: string };
// 下载: 文件从 off 开始; tar 为真时把目录打包成 tar.gz 流 (不能续传, 断了从头来)
export type FsReadFrame = Req & { t: "fs_read"; path: string; off?: number; tar?: true };
// 上传: 先写到同目录 .<名字>.hxpart, fs_done 后改名; fresh 为真时丢掉旧的 .hxpart 从 0 开始, 否则回包的 off 是可续传的位置
export type FsWriteFrame = Req & { t: "fs_write"; path: string; size: number; fresh?: true };
export type FsMkdirFrame = Req & { t: "fs_mkdir"; path: string };
export type FsRenameFrame = Req & { t: "fs_rename"; path: string; to: string };
export type FsRmFrame = Req & { t: "fs_rm"; path: string };
// 双向: 数据块, 确认, 结束, 取消
export type FsDataFrame = Req & { t: "fs_data"; off: number; d: string };
export type FsAckFrame = Req & { t: "fs_ack"; off: number };
export type FsDoneFrame = Req & { t: "fs_done"; size?: number };
export type FsCancelFrame = Req & { t: "fs_cancel"; reason?: string };
// 探针回包: err 有值即失败; 其余按请求带 path / entries / home / more / stat / size / off / name
export type FsResFrame = Req & {
  t: "fs_res";
  err?: string;
  path?: string;
  home?: string;
  entries?: FsEntry[];
  more?: true;
  stat?: FsStat;
  size?: number;
  off?: number;
  name?: string;
};
export type FsFrame =
  | FsListFrame
  | FsStatFrame
  | FsReadFrame
  | FsWriteFrame
  | FsMkdirFrame
  | FsRenameFrame
  | FsRmFrame
  | FsDataFrame
  | FsAckFrame
  | FsDoneFrame
  | FsCancelFrame
  | FsResFrame;
// 只能由客户端发起的帧; 其余 (数据, 确认, 结束, 取消) 双向, fs_res 只能由探针发
export const FS_CLIENT_ONLY = ["fs_list", "fs_stat", "fs_read", "fs_write", "fs_mkdir", "fs_rename", "fs_rm"] as const;
export const FS_PROBE_ONLY = ["fs_res"] as const;

const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const isPath = (v: unknown): v is string => str(v, MAX_PATH);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function parseEntry(v: unknown): FsEntry | null {
  if (typeof v !== "object" || v === null) return null;
  const e = v as Record<string, unknown>;
  if (!str(e.n, MAX_NAME) || !isNum(e.s) || !isNum(e.m)) return null;
  return { n: e.n, s: e.s, m: e.m, ...(e.d === true ? { d: true as const } : {}), ...(e.l === true ? { l: true as const } : {}) };
}

function parseRes(f: Record<string, unknown>, r: Req): FsResFrame | null {
  const out: FsResFrame = { t: "fs_res", ...r };
  if (typeof f.err === "string") out.err = f.err.slice(0, MAX_ERR);
  if (isPath(f.path)) out.path = f.path;
  if (isPath(f.home)) out.home = f.home;
  if (str(f.name, MAX_NAME)) out.name = f.name;
  if (isNum(f.size)) out.size = f.size;
  if (isSeq(f.off)) out.off = f.off;
  if (f.more === true) out.more = true;
  if (f.stat && typeof f.stat === "object") {
    const s = parseEntry({ ...(f.stat as object), n: "-" });
    if (s) out.stat = { s: s.s, m: s.m, ...(s.d ? { d: true as const } : {}), ...(s.l ? { l: true as const } : {}) };
  }
  if (Array.isArray(f.entries)) {
    if (f.entries.length > FS_MAX_ENTRIES) return null;
    out.entries = f.entries.map(parseEntry).filter((e): e is FsEntry => e !== null);
  }
  return out;
}

export function parseFsFrame(f: Record<string, unknown>): FsFrame | null {
  if (!str(f.sid, MAX_SID) || !str(f.id, MAX_ID)) return null;
  const r: Req = { sid: f.sid, id: f.id };
  switch (f.t) {
    case "fs_list":
      return f.path === undefined || f.path === "" ? { t: "fs_list", ...r } : isPath(f.path) ? { t: "fs_list", ...r, path: f.path } : null;
    case "fs_stat":
    case "fs_mkdir":
    case "fs_rm":
      return isPath(f.path) ? { t: f.t, ...r, path: f.path } : null;
    case "fs_read":
      if (!isPath(f.path)) return null;
      return { t: "fs_read", ...r, path: f.path, ...(isSeq(f.off) ? { off: f.off } : {}), ...(f.tar === true ? { tar: true as const } : {}) };
    case "fs_write":
      if (!isPath(f.path) || !isSeq(f.size)) return null;
      return { t: "fs_write", ...r, path: f.path, size: f.size, ...(f.fresh === true ? { fresh: true as const } : {}) };
    case "fs_rename":
      return isPath(f.path) && isPath(f.to) ? { t: "fs_rename", ...r, path: f.path, to: f.to } : null;
    case "fs_data":
      return isSeq(f.off) && typeof f.d === "string" && f.d.length <= TERM_MAX_DATA ? { t: "fs_data", ...r, off: f.off, d: f.d } : null;
    case "fs_ack":
      return isSeq(f.off) ? { t: "fs_ack", ...r, off: f.off } : null;
    case "fs_done":
      return { t: "fs_done", ...r, ...(isSeq(f.size) ? { size: f.size } : {}) };
    case "fs_cancel":
      return { t: "fs_cancel", ...r, ...(typeof f.reason === "string" ? { reason: f.reason.slice(0, MAX_ERR) } : {}) };
    case "fs_res":
      return parseRes(f, r);
    default:
      return null;
  }
}
