// 终端页的 Docker 面板 (#206): dk_* 帧与 fs_* 一样挂在一个已接上的终端会话 (sid) 上, 鉴权与终端完全相同 (能开终端就能 docker)。
// 探针读本机 Docker Engine API (unix socket), 只做查看与启停 / 重启; 交互式进入容器由页面在终端标签里跑 docker exec -it。
import { TERM_MAX_DATA } from "./term";

export const DK_FRAME_PREFIX = "dk_";
export const DK_ACTIONS = ["start", "stop", "restart"] as const;
export type DkAction = (typeof DK_ACTIONS)[number];
export const DK_LOG_TAIL = 500;
const MAX_SID = 64;
const MAX_ID = 64;
const MAX_CID = 128;
const MAX_ERR = 300;
const MAX_TAIL = 10_000;
const MAX_CONTAINERS = 500;

// 端口: priv 容器内端口, pub 主机上的对外端口 (没发布就没有), ip 绑定的主机地址
export type DkPort = { priv: number; pub?: number; ip?: string; type: string };
// 挂载: type bind / volume / tmpfs, src 主机路径或卷名, dst 容器内路径
export type DkMount = { type: string; src: string; dst: string; rw: boolean };
export type DkContainer = {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  created: number;
  ports: DkPort[];
  mounts: DkMount[];
  project?: string;
  service?: string;
  cmd?: string;
};

type Req = { sid: string; id: string };
export type DkListFrame = Req & { t: "dk_list" };
// 日志: 先给最近 tail 行, 再一直跟随, 直到 dk_cancel 或会话断开
export type DkLogsFrame = Req & { t: "dk_logs"; cid: string; tail?: number };
export type DkActionFrame = Req & { t: "dk_action"; cid: string; action: DkAction };
export type DkCancelFrame = Req & { t: "dk_cancel" };
// 探针回包; err 有值即失败; available 为假表示这台主机没有 Docker 或没权限 (err 写原因)
export type DkResFrame = Req & { t: "dk_res"; err?: string; available?: boolean; containers?: DkContainer[] };
// 日志块 (base64, 已去掉 Docker 多路复用的帧头) 与结束
export type DkLogFrame = Req & { t: "dk_log"; d: string };
export type DkEndFrame = Req & { t: "dk_end"; reason?: string };
export type DkFrame = DkListFrame | DkLogsFrame | DkActionFrame | DkCancelFrame | DkResFrame | DkLogFrame | DkEndFrame;
export const DK_CLIENT_ONLY = ["dk_list", "dk_logs", "dk_action", "dk_cancel"] as const;
export const DK_PROBE_ONLY = ["dk_res", "dk_log", "dk_end"] as const;

const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const text = (v: unknown, max = 512): string => (typeof v === "string" ? v.slice(0, max) : "");
const int = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

function parseContainer(v: unknown): DkContainer | null {
  if (typeof v !== "object" || v === null) return null;
  const c = v as Record<string, unknown>;
  if (!str(c.id, MAX_CID)) return null;
  const ports = (Array.isArray(c.ports) ? c.ports : []).flatMap((p): DkPort[] => {
    const o = (p ?? {}) as Record<string, unknown>;
    if (!int(o.priv)) return [];
    return [{ priv: o.priv, type: text(o.type, 8) || "tcp", ...(int(o.pub) ? { pub: o.pub } : {}), ...(typeof o.ip === "string" && o.ip ? { ip: text(o.ip, 64) } : {}) }];
  });
  const mounts = (Array.isArray(c.mounts) ? c.mounts : []).flatMap((m): DkMount[] => {
    const o = (m ?? {}) as Record<string, unknown>;
    return typeof o.dst === "string" ? [{ type: text(o.type, 16), src: text(o.src, 1024), dst: text(o.dst, 1024), rw: o.rw !== false }] : [];
  });
  const out: DkContainer = { id: c.id, name: text(c.name, 256), image: text(c.image, 512), state: text(c.state, 32), status: text(c.status, 128), created: int(c.created) ? c.created : 0, ports, mounts };
  if (typeof c.project === "string" && c.project) out.project = text(c.project, 128);
  if (typeof c.service === "string" && c.service) out.service = text(c.service, 128);
  if (typeof c.cmd === "string" && c.cmd) out.cmd = text(c.cmd, 1024);
  return out;
}

export function parseDkFrame(f: Record<string, unknown>): DkFrame | null {
  if (!str(f.sid, MAX_SID) || !str(f.id, MAX_ID)) return null;
  const r: Req = { sid: f.sid, id: f.id };
  switch (f.t) {
    case "dk_list":
    case "dk_cancel":
      return { t: f.t, ...r };
    case "dk_logs":
      if (!str(f.cid, MAX_CID)) return null;
      return { t: "dk_logs", ...r, cid: f.cid, ...(int(f.tail) && f.tail <= MAX_TAIL ? { tail: f.tail } : {}) };
    case "dk_action":
      if (!str(f.cid, MAX_CID) || !(DK_ACTIONS as readonly unknown[]).includes(f.action)) return null;
      return { t: "dk_action", ...r, cid: f.cid, action: f.action as DkAction };
    case "dk_res": {
      const out: DkResFrame = { t: "dk_res", ...r };
      if (typeof f.err === "string") out.err = f.err.slice(0, MAX_ERR);
      if (typeof f.available === "boolean") out.available = f.available;
      if (Array.isArray(f.containers)) {
        if (f.containers.length > MAX_CONTAINERS) return null;
        out.containers = f.containers.map(parseContainer).filter((c): c is DkContainer => c !== null);
      }
      return out;
    }
    case "dk_log":
      return typeof f.d === "string" && f.d.length <= TERM_MAX_DATA ? { t: "dk_log", ...r, d: f.d } : null;
    case "dk_end":
      return { t: "dk_end", ...r, ...(typeof f.reason === "string" ? { reason: f.reason.slice(0, MAX_ERR) } : {}) };
    default:
      return null;
  }
}
