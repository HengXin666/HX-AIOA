import { API_V1 } from "./constants";
import type { FileRef } from "./files";

// 网盘 (#154): HX-CF-Drive 目录树的一个视图, 归主人; 成员只用主人授权的文件夹 (#188), 见 docs/features/drive.md。
// 主 Hub 只签通行证与处理 save / attach, 其余接口由 Worker 验通行证后经 Service Binding 转给 Drive, 不进 DO。

export const PATH_DRIVE = `${API_V1}/drive`;
export const PATH_DRIVE_PASS = `${PATH_DRIVE}/pass`;
export const PATH_DRIVE_SAVE = `${PATH_DRIVE}/save`;
export const PATH_DRIVE_ATTACH = `${PATH_DRIVE}/attach`;
// 网盘授权 (#188): 主人把网盘里的一个文件夹授权给某个成员, 只读或可写; GET 列表, PUT 设置, DELETE ?user= 收回
export const PATH_DRIVE_GRANTS = `${PATH_DRIVE}/grants`;
// 通行证放这个请求头; 也接受 Authorization: Bearer <AUTH_TOKEN>
export const HEADER_DRIVE_PASS = "X-Aioa-Drive";
export const DRIVE_PASS_PREFIX = "dp1.";
export const DRIVE_PASS_TTL_MS = 3600_000;
// 签名直链有效期 (秒)
export const DRIVE_LINK_TTL_SEC = 6 * 3600;
export const DRIVE_PATH_MAX = 1024;
export const DRIVE_NAME_MAX = 255;
// 网盘的独立根目录 (相对 Drive 令牌根, #158): 令牌根 /aioa 时是 /aioa/drive, 根 / 时是 /drive; 客户端只看到它下面的相对路径
export const DRIVE_ROOT_DIR = "/drive";
// "存到网盘" 不给 path 时存到这里 (网盘内路径)
export const DRIVE_SAVE_DIR = "/聊天文件";
// 409 的 code: 服务端复制不了, 客户端改为自己上传
export const DRIVE_NEED_UPLOAD = "need_upload";
// Drive 的分段大小: 超过这么多片的上传按组 fold 再 commit (#157)
export const DRIVE_PART_SIZE = 256;

/** Drive 的节点 (publicNode), 时间为毫秒。 */
export type DriveNode = {
  id: string;
  name: string;
  kind: "dir" | "file";
  size: number;
  mime: string | null;
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
};
export type DriveList = { path: string; items: DriveNode[] };
export type DriveSearchItem = DriveNode & { path: string };
export type DriveTrashItem = DriveNode & { deletedAt: number };
// root: 网盘根在 Drive 里的绝对路径; migrated: 这次从旧位置迁进网盘根的条目数 (#158)
export const DRIVE_MODES = ["read", "write"] as const;
export type DriveMode = (typeof DRIVE_MODES)[number];
export type DriveGrant = { user: string; path: string; mode: DriveMode; at: number };
// scope: 成员的通行证只看得到授权的文件夹 (它就是成员眼里的 "/"), read 时不能改动; 主人没有 scope
export type DrivePass = { pass: string; expires: number; root: string; whole: boolean; migrated?: number; scope?: { path: string; mode: DriveMode } };
export type DriveShare = { id: string; nodeId: string; name: string; url: string; expiresAt: number | null; createdAt: number; hasPassword: boolean };
export type DriveUploadInit =
  | { done: true; node: DriveNode }
  // direct: Drive (v0.4 起) 的公网分片地址, 客户端不带令牌只凭票据直传; 没有时只能经 Worker 的 /drive/chunk 转发 (#157)
  | { done: false; ticket: string; chunkSize: number; chunkCount: number; direct?: string };
export type DriveStats = { files: number; dirs: number; bytes: number } | null;
export type DriveAttachResult = { file: FileRef };

const SEP = "/";
const BAD_SEG = new Set([".", ".."]);
// 反斜杠与控制字符一律拒绝 (Drive 的名字校验之外再挡一层, 防止各端对路径的理解不一致)
const BAD_CHARS = /[\\\u0000-\u001f\u007f]/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** 规范化目录路径: 必须以 / 开头, 合并重复的 /, 去掉末尾 /; 含 . .. 段或非法字符时返回 null。 */
export function normalizeDrivePath(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith(SEP) || raw.length > DRIVE_PATH_MAX || BAD_CHARS.test(raw)) return null;
  const segs = raw.split(SEP).filter((s) => s !== "");
  if (segs.some((s) => BAD_SEG.has(s) || s.length > DRIVE_NAME_MAX)) return null;
  return SEP + segs.join(SEP);
}

/** 单个名字: 非空, 不含 / 与非法字符, 不是 . .. */
export function isDriveName(raw: unknown): raw is string {
  return typeof raw === "string" && raw.trim() === raw && raw.length > 0 && raw.length <= DRIVE_NAME_MAX && !raw.includes(SEP) && !BAD_CHARS.test(raw) && !BAD_SEG.has(raw);
}

export function isDriveId(raw: unknown): raw is string {
  return typeof raw === "string" && ID_RE.test(raw);
}

// 聊天附件所在 (Drive 绝对路径), 月目录 YYYY-MM 在它下面
export const DRIVE_AIOA_DIR = "/aioa";
