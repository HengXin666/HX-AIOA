// Docker 页 (#206): dk_* 帧与 fs_* 一样挂在一个已接上的会话 (sid) 上, 鉴权与终端完全相同 (能开终端就能 docker)。
// 独立页面开 kind = "dk" 的会话 (探针不开 pty), 只有 DK_PROBE_MIN 起的探针认; 更早的探针只能挂在终端会话上。
// 探针读本机 Docker Engine API (unix socket), 只做查看与启停 / 重启; 交互式进入容器由页面在终端标签里跑 docker exec -it。
import { TERM_MAX_DATA } from "./term";

export const DK_FRAME_PREFIX = "dk_";
export const DK_ACTIONS = ["start", "stop", "restart"] as const;
export type DkAction = (typeof DK_ACTIONS)[number];
export const DK_LOG_TAIL = 500;
// 认 kind = "dk" 会话, dk_inspect, dk_compose 与 compose 标签的最低探针版本 (与 PROBE_VERSION 同步加)
export const DK_PROBE_MIN = 7;
// compose 文件: 每个最多读这么多字节, 一个项目最多这么多个 (一帧装得下)
export const DK_COMPOSE_MAX_BYTES = 64 * 1024;
export const DK_COMPOSE_MAX_FILES = 8;
// compose 写在容器上的标签 (探针读; 配置文件是逗号分隔的绝对路径)
export const DK_LABEL_PROJECT = "com.docker.compose.project";
export const DK_LABEL_WORKDIR = "com.docker.compose.project.working_dir";
export const DK_LABEL_FILES = "com.docker.compose.project.config_files";
export const DK_LABEL_SERVICE = "com.docker.compose.service";
const MAX_SID = 64;
const MAX_ID = 64;
const MAX_CID = 128;
const MAX_ERR = 300;
const MAX_TAIL = 10_000;
const MAX_CONTAINERS = 500;
const MAX_PATH = 4096;
const MAX_ENV = 500;
const MAX_ENV_LEN = 8192;
const MAX_NETS = 32;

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
  // compose 项目的工作目录与配置文件 (标签里的原样路径)
  workdir?: string;
  configFiles?: string[];
};
// 单个容器的详情 (dk_inspect): 环境变量 KEY=VALUE, 重启策略, 网络与地址, 启动时刻 (ISO), 健康检查状态
export type DkInspect = { env: string[]; restart?: string; networks: { name: string; ip?: string }[]; started?: string; health?: string };
// compose 配置文件: 读到了给 text, 读不到给 err (不存在, 没权限, 太大)
export type DkComposeFile = { path: string; text?: string; err?: string };

type Req = { sid: string; id: string };
export type DkListFrame = Req & { t: "dk_list" };
// 日志: 先给最近 tail 行, 再一直跟随, 直到 dk_cancel 或会话断开
export type DkLogsFrame = Req & { t: "dk_logs"; cid: string; tail?: number };
export type DkActionFrame = Req & { t: "dk_action"; cid: string; action: DkAction };
export type DkCancelFrame = Req & { t: "dk_cancel" };
export type DkInspectFrame = Req & { t: "dk_inspect"; cid: string };
// 读一个 compose 项目的配置文件: 探针只读这个项目的容器标签里写着的文件, 不收页面给的路径
export type DkComposeFrame = Req & { t: "dk_compose"; project: string };
// 探针回包; err 有值即失败; available 为假表示这台主机没有 Docker 或没权限 (err 写原因)
export type DkResFrame = Req & { t: "dk_res"; err?: string; available?: boolean; containers?: DkContainer[]; inspect?: DkInspect; files?: DkComposeFile[] };
// 日志块 (base64, 已去掉 Docker 多路复用的帧头) 与结束
export type DkLogFrame = Req & { t: "dk_log"; d: string };
export type DkEndFrame = Req & { t: "dk_end"; reason?: string };
export type DkFrame = DkListFrame | DkLogsFrame | DkActionFrame | DkCancelFrame | DkInspectFrame | DkComposeFrame | DkResFrame | DkLogFrame | DkEndFrame;
export const DK_CLIENT_ONLY = ["dk_list", "dk_logs", "dk_action", "dk_cancel", "dk_inspect", "dk_compose"] as const;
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
  const out: DkContainer = {
    id: c.id,
    name: text(c.name, 256),
    image: text(c.image, 512),
    state: text(c.state, 32),
    status: text(c.status, 128),
    created: int(c.created) ? c.created : 0,
    ports,
    mounts,
  };
  if (typeof c.project === "string" && c.project) out.project = text(c.project, 128);
  if (typeof c.service === "string" && c.service) out.service = text(c.service, 128);
  if (typeof c.cmd === "string" && c.cmd) out.cmd = text(c.cmd, 1024);
  if (typeof c.workdir === "string" && c.workdir) out.workdir = text(c.workdir, MAX_PATH);
  if (Array.isArray(c.configFiles))
    out.configFiles = c.configFiles
      .filter((p): p is string => typeof p === "string" && !!p)
      .slice(0, DK_COMPOSE_MAX_FILES)
      .map((p) => text(p, MAX_PATH));
  return out;
}

function parseInspect(v: unknown): DkInspect | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const env = (Array.isArray(o.env) ? o.env : [])
    .filter((e): e is string => typeof e === "string")
    .slice(0, MAX_ENV)
    .map((e) => text(e, MAX_ENV_LEN));
  const networks = (Array.isArray(o.networks) ? o.networks : []).slice(0, MAX_NETS).flatMap((n) => {
    const x = (n ?? {}) as Record<string, unknown>;
    return typeof x.name === "string" && x.name ? [{ name: text(x.name, 128), ...(typeof x.ip === "string" && x.ip ? { ip: text(x.ip, 64) } : {}) }] : [];
  });
  const out: DkInspect = { env, networks };
  for (const k of ["restart", "started", "health"] as const) if (typeof o[k] === "string" && o[k]) out[k] = text(o[k], 64);
  return out;
}

function parseFiles(v: unknown[]): DkComposeFile[] {
  return v.slice(0, DK_COMPOSE_MAX_FILES).flatMap((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    if (!str(o.path, MAX_PATH)) return [];
    const f: DkComposeFile = { path: o.path };
    if (typeof o.text === "string") f.text = o.text.slice(0, DK_COMPOSE_MAX_BYTES);
    if (typeof o.err === "string") f.err = o.err.slice(0, MAX_ERR);
    return [f];
  });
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
    case "dk_inspect":
      return str(f.cid, MAX_CID) ? { t: "dk_inspect", ...r, cid: f.cid } : null;
    case "dk_compose":
      return str(f.project, MAX_CID) ? { t: "dk_compose", ...r, project: f.project } : null;
    case "dk_res": {
      const out: DkResFrame = { t: "dk_res", ...r };
      if (typeof f.err === "string") out.err = f.err.slice(0, MAX_ERR);
      if (typeof f.available === "boolean") out.available = f.available;
      if (Array.isArray(f.containers)) {
        if (f.containers.length > MAX_CONTAINERS) return null;
        out.containers = f.containers.map(parseContainer).filter((c): c is DkContainer => c !== null);
      }
      const inspect = parseInspect(f.inspect);
      if (inspect) out.inspect = inspect;
      if (Array.isArray(f.files)) out.files = parseFiles(f.files);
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
