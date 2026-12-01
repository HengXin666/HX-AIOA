// 终端: App ⇄ Hub ⇄ 探针 原样转发字节 (base64), 服务端不落库。
// 三道门: key 带 probe:shell, 探针本地 AIOA_SHELL=1 启动, owner 每次输入密码换一张 60 秒的票据。
// 断线不丢会话 (#126): 客户端断开只算 "脱离" (term_detach), 会话在探针上保留; 凭 term_ready 下发的恢复凭证 term_attach 接回, 按输出字节序号补发。
export const TERM_FRAME_PREFIX = "term";
export const TERM_TICKET_MS = 60_000;
// 兼容旧名: 现在只在 "没有任何连接也没有输入" 时计时, 见 TERM_KEEP_MS
export const TERM_IDLE_MS = 15 * 60_000;
// 没有客户端连着的会话在探针上保留多久 (探针可用 AIOA_TERM_KEEP_MIN 改)
export const TERM_KEEP_MS = 30 * 60_000;
// 探针每个会话的输出环形缓冲
export const TERM_RING_BYTES = 1024 * 1024;
// 已发未确认的输出超过这么多, 探针暂停读 pty; 客户端每收这么多 (或定时) 回一次 term_ack
export const TERM_ACK_WINDOW = 512 * 1024;
export const TERM_ACK_EVERY = 64 * 1024;
export const TERM_MAX_DATA = 64 * 1024;
export const TERM_MAX_SESSIONS = 8;
const MAX_SID = 64;
const MAX_TICKET = 256;
const MAX_REASON = 120;
const MAX_DIM = 1000;
const MAX_PATH = 4096;

// 会话种类: 不写是交互终端 (pty); "dk" 是 Docker 页 (#206) 的会话, 探针不开 pty, 只给 dk_* 帧挂靠, 门槛与终端相同
export const TERM_KIND_DK = "dk";
export type TermKind = typeof TERM_KIND_DK;
// 客户端开会话; 服务端校验票据后改写为不带票据的同名帧发给探针
export type TermOpenFrame = { t: "term_open"; sid: string; subject?: string; ticket?: string; cols: number; rows: number; cwd?: string; kind?: TermKind };
// 打开或接回成功: resume 是下次接回用的一次性凭证 (每次接回都换新), from 是接下来补发输出的起始序号, trunc 表示请求的序号已被缓冲覆盖
export type TermReadyFrame = { t: "term_ready"; sid: string; resume?: string; from?: number; trunc?: boolean };
// 输出 (探针 → 客户端) 带 seq = 这一块第一个字节的序号; 输入不带
export type TermDataFrame = { t: "term"; sid: string; d: string; seq?: number };
export type TermResizeFrame = { t: "term_resize"; sid: string; cols: number; rows: number };
export type TermCloseFrame = { t: "term_close"; sid: string; reason?: string };
// 免密码接回: 客户端发给 Hub 时带 subject, Hub 去掉后转给探针
export type TermAttachFrame = { t: "term_attach"; sid: string; subject?: string; resume: string; from: number; cols?: number; rows?: number };
// 一端断开: Hub → 探针 (客户端走了, 会话保留), Hub → 客户端 (主机断了, 稍后重试接回)
export type TermDetachFrame = { t: "term_detach"; sid: string; reason?: string };
export type TermAckFrame = { t: "term_ack"; sid: string; seq: number };
export type TermFrame = TermOpenFrame | TermReadyFrame | TermDataFrame | TermResizeFrame | TermCloseFrame | TermAttachFrame | TermDetachFrame | TermAckFrame;

const isSid = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_SID;
const isDim = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_DIM;
export const isSeq = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const reason = (f: Record<string, unknown>) => (typeof f.reason === "string" ? { reason: f.reason.slice(0, MAX_REASON) } : {});

function parseAttach(f: Record<string, unknown>, sid: string): TermAttachFrame | null {
  if (typeof f.resume !== "string" || !f.resume || f.resume.length > MAX_TICKET || !isSeq(f.from)) return null;
  const out: TermAttachFrame = { t: "term_attach", sid, resume: f.resume, from: f.from };
  if (typeof f.subject === "string" && f.subject.length <= MAX_SID) out.subject = f.subject;
  if (isDim(f.cols) && isDim(f.rows)) Object.assign(out, { cols: f.cols, rows: f.rows });
  return out;
}

function parseReady(f: Record<string, unknown>, sid: string): TermReadyFrame {
  const out: TermReadyFrame = { t: "term_ready", sid };
  if (typeof f.resume === "string" && f.resume.length <= MAX_TICKET) out.resume = f.resume;
  if (isSeq(f.from)) out.from = f.from;
  if (f.trunc === true) out.trunc = true;
  return out;
}

export function parseTermFrame(f: Record<string, unknown>): TermFrame | null {
  if (!isSid(f.sid)) return null;
  switch (f.t) {
    case "term_open": {
      if (!isDim(f.cols) || !isDim(f.rows)) return null;
      const out: TermOpenFrame = { t: "term_open", sid: f.sid, cols: f.cols, rows: f.rows };
      if (typeof f.subject === "string" && f.subject.length <= MAX_SID) out.subject = f.subject;
      if (typeof f.ticket === "string" && f.ticket.length <= MAX_TICKET) out.ticket = f.ticket;
      if (typeof f.cwd === "string" && f.cwd.length <= MAX_PATH) out.cwd = f.cwd;
      if (f.kind === TERM_KIND_DK) out.kind = TERM_KIND_DK;
      return out;
    }
    case "term_ready":
      return parseReady(f, f.sid);
    case "term":
      if (typeof f.d !== "string" || f.d.length > TERM_MAX_DATA) return null;
      return isSeq(f.seq) ? { t: "term", sid: f.sid, d: f.d, seq: f.seq } : { t: "term", sid: f.sid, d: f.d };
    case "term_resize":
      return isDim(f.cols) && isDim(f.rows) ? { t: "term_resize", sid: f.sid, cols: f.cols, rows: f.rows } : null;
    case "term_close":
      return { t: "term_close", sid: f.sid, ...reason(f) };
    case "term_attach":
      return parseAttach(f, f.sid);
    case "term_detach":
      return { t: "term_detach", sid: f.sid, ...reason(f) };
    case "term_ack":
      return isSeq(f.seq) ? { t: "term_ack", sid: f.sid, seq: f.seq } : null;
    default:
      return null;
  }
}
