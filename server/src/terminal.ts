import {
  DK_CLIENT_ONLY,
  DK_FRAME_PREFIX,
  DK_PROBE_MIN,
  DK_PROBE_ONLY,
  TERM_KIND_DK,
  FS_CLIENT_ONLY,
  FS_FRAME_PREFIX,
  FS_PROBE_ONLY,
  type DkFrame,
  TERM_MAX_SESSIONS,
  TERM_TICKET_MS,
  type FsFrame,
  type TermAttachFrame,
  type TermFrame,
  type TermOpenFrame,
} from "@hx-aioa/protocol";
import { hmac, randomId, safeEqual } from "./auth";
import { isProbe } from "./metrics";
import { type Attachment, attOf, sendFrame } from "./sockets";

const TICKET_SEP = ".";
const NONCE_PREFIX = "n";
const ERR_TICKET = "票据无效或已过期, 请重新输入密码";
const ERR_NO_HOST = "主机不在线或没有开启终端";
const ERR_BUSY = "这台主机的终端会话已满";
const ERR_NO_SESSION = "会话不存在";
const ERR_DENIED = "只有主账号能用终端";
const ERR_OLD_PROBE = "这台主机的探针版本太旧, 不支持独立的 Docker 页, 请在主机页更新探针";
const DETACH_HOST = "主机连接断开";
const TAKEN = "已在其他设备接回";

type Audit = (text: string, loud: boolean) => Promise<void>;

const termsOf = (ws: WebSocket) => attOf(ws).terms ?? [];

function setTerms(ws: WebSocket, terms: string[]): void {
  ws.serializeAttachment({ ...attOf(ws), terms } satisfies Attachment);
}

// 只有主账号的前台连接能开 / 接回 / 操作终端与文件
const isOwnerClient = (att: Attachment) => att.role === "client" && !att.member;
// 探针只能回 ready / 数据 / 关闭; 客户端只能发数据 / 调大小 / 确认 / 关闭 (open, attach 单独处理)
const FROM_PROBE = new Set<string>(["term_ready", "term", "term_close"]);
const FROM_CLIENT = new Set<string>(["term", "term_resize", "term_ack", "term_close"]);
// 文件帧与 Docker 帧 (#206) 同一套规则: 挂在已接上的终端会话上, 方向受限
const FS_CLIENT = new Set<string>([...FS_CLIENT_ONLY, ...DK_CLIENT_ONLY]);
const FS_PROBE = new Set<string>([...FS_PROBE_ONLY, ...DK_PROBE_ONLY]);
const resOf = (f: FsFrame | DkFrame) => (f.t.startsWith(DK_FRAME_PREFIX) ? "dk_res" : "fs_res");

// 终端中转: 会话只记在两端连接的 attachment 里 (sid 列表), 字节原样转发, 不写库。
// 客户端断开只是脱离: 探针那边的 sid 保留 (仍占名额), 由探针按自己的保留时长结束并回 term_close
export class Terminals {
  constructor(
    private readonly all: () => WebSocket[],
    private readonly secret: () => string,
    private readonly audit: Audit,
  ) {}

  // 票据 = 主体.过期时间.随机数.签名, 无状态, 60 秒内有效
  async ticket(subject: string, now = Date.now()): Promise<{ ticket: string; exp: number }> {
    const exp = now + TERM_TICKET_MS;
    const body = [subject, exp, randomId(NONCE_PREFIX)].join(TICKET_SEP);
    return { ticket: `${body}${TICKET_SEP}${await hmac(this.secret(), body)}`, exp };
  }

  async verify(ticket: string, subject: string, now = Date.now()): Promise<boolean> {
    const parts = ticket.split(TICKET_SEP);
    if (parts.length !== 4 || parts[0] !== subject || Number(parts[1]) < now) return false;
    const body = parts.slice(0, 3).join(TICKET_SEP);
    return safeEqual(parts[3]!, await hmac(this.secret(), body));
  }

  // 探针连接: 认 offer 了该主体, key 带 probe:shell, 且探针自己声明开了终端
  probeFor(subject: string): WebSocket | undefined {
    return this.all().find((ws) => {
      const a = attOf(ws);
      return isProbe(a) && a.shell === true && (a.offer ?? []).includes(subject) && a.host?.info.shell === true;
    });
  }

  // 会话另一端: 客户端找探针, 探针找客户端
  private peerOf(ws: WebSocket, sid: string, wantProbe: boolean): WebSocket | undefined {
    return this.all().find((o) => o !== ws && isProbe(attOf(o)) === wantProbe && termsOf(o).includes(sid));
  }

  route(ws: WebSocket, att: Attachment, f: TermFrame | FsFrame | DkFrame): Promise<void> | void {
    return f.t.startsWith(FS_FRAME_PREFIX) || f.t.startsWith(DK_FRAME_PREFIX) ? this.fs(ws, att, f as FsFrame | DkFrame) : this.handle(ws, att, f as TermFrame);
  }

  async handle(ws: WebSocket, att: Attachment, f: TermFrame): Promise<void> {
    if (f.t === "term_open") return this.open(ws, att, f);
    if (f.t === "term_attach") return this.attach(ws, att, f);
    const probe = isProbe(att);
    // 客户端主动脱离 (#1301): 安卓界面退到后台但长连接还在 (:link 共用), 会话留在探针上, 回来凭 term_attach 接回
    if (f.t === "term_detach" && !probe) return this.detach(ws, f.sid);
    if (!(probe ? FROM_PROBE : FROM_CLIENT).has(f.t)) return;
    if (!probe && !isOwnerClient(att)) return void sendFrame(ws, { t: "term_close", sid: f.sid, reason: ERR_DENIED });
    if (!termsOf(ws).includes(f.sid)) {
      if (!probe) sendFrame(ws, { t: "term_close", sid: f.sid, reason: ERR_NO_SESSION });
      return;
    }
    const peer = this.peerOf(ws, f.sid, !probe);
    if (f.t === "term_close") {
      if (peer) sendFrame(peer, f);
      this.drop(ws, f.sid);
      if (peer) this.drop(peer, f.sid);
      const subject = probe ? att.offer?.[0] : peer ? attOf(peer).offer?.[0] : undefined;
      await this.audit(`终端已关闭: ${subject ?? "?"}${f.reason ? ` (${f.reason})` : ""}`, false);
      return;
    }
    if (peer) return void sendFrame(peer, f);
    // 客户端那边主机没了: 让它稍后接回; 探针那边客户端没了: 已发过 detach, 丢掉输出 (缓冲在探针)
    if (!probe) {
      this.drop(ws, f.sid);
      sendFrame(ws, { t: "term_detach", sid: f.sid, reason: DETACH_HOST });
    }
  }

  // 文件帧: 必须挂在本连接已接上的终端会话上, 方向受限
  fs(ws: WebSocket, att: Attachment, f: FsFrame | DkFrame): void {
    const probe = isProbe(att);
    if (probe ? FS_CLIENT.has(f.t) : FS_PROBE.has(f.t)) return;
    const t = resOf(f);
    if (!probe && !isOwnerClient(att)) return void sendFrame(ws, { t, sid: f.sid, id: f.id, err: ERR_DENIED });
    if (!termsOf(ws).includes(f.sid)) {
      if (!probe) sendFrame(ws, { t, sid: f.sid, id: f.id, err: ERR_NO_SESSION });
      return;
    }
    const peer = this.peerOf(ws, f.sid, !probe);
    if (peer) return void sendFrame(peer, f);
    if (!probe) sendFrame(ws, { t, sid: f.sid, id: f.id, err: DETACH_HOST });
  }

  private async open(ws: WebSocket, att: Attachment, f: TermOpenFrame): Promise<void> {
    const fail = (reason: string) => void sendFrame(ws, { t: "term_close", sid: f.sid, reason });
    if (!isOwnerClient(att) || !f.subject || !f.ticket) return fail(ERR_TICKET);
    if (!(await this.verify(f.ticket, f.subject))) return fail(ERR_TICKET);
    const probe = this.probeFor(f.subject);
    if (!probe) return fail(ERR_NO_HOST);
    const dk = f.kind === TERM_KIND_DK;
    // 旧探针不认 kind, 会照常开一个 pty: 在这里挡住
    if (dk && (attOf(probe).host?.info.pv ?? 0) < DK_PROBE_MIN) return fail(ERR_OLD_PROBE);
    if (termsOf(probe).length >= TERM_MAX_SESSIONS) return fail(ERR_BUSY);
    if (this.all().some((o) => termsOf(o).includes(f.sid))) return fail(ERR_BUSY);
    setTerms(ws, [...termsOf(ws), f.sid]);
    setTerms(probe, [...termsOf(probe), f.sid]);
    sendFrame(probe, { t: "term_open", sid: f.sid, cols: f.cols, rows: f.rows, ...(f.cwd ? { cwd: f.cwd } : {}), ...(dk ? { kind: TERM_KIND_DK } : {}) });
    await this.audit(`${dk ? "Docker 页已连接" : "终端已打开"}: ${f.subject} (设备 ${att.device})`, !dk);
  }

  // 免密码接回: 凭证只有探针能验 (只在探针内存里), Hub 只认主账号并按主体找到探针; 不记审计, 避免断线重连刷屏
  private attach(ws: WebSocket, att: Attachment, f: TermAttachFrame): void {
    if (!isOwnerClient(att)) return void sendFrame(ws, { t: "term_close", sid: f.sid, reason: ERR_DENIED });
    const probe = f.subject ? this.probeFor(f.subject) : undefined;
    if (!probe) return void sendFrame(ws, { t: "term_detach", sid: f.sid, reason: ERR_NO_HOST });
    if (!termsOf(probe).includes(f.sid)) {
      // 探针重连过: Hub 已忘了这个 sid, 由探针按凭证判断会话是否还在
      if (termsOf(probe).length >= TERM_MAX_SESSIONS) return void sendFrame(ws, { t: "term_close", sid: f.sid, reason: ERR_BUSY });
      setTerms(probe, [...termsOf(probe), f.sid]);
    }
    // 别的连接还挂着同一会话 (另一台设备): 让它退下, 一个会话同时只接一端
    for (const o of this.all()) {
      if (o === ws || o === probe || !termsOf(o).includes(f.sid)) continue;
      this.drop(o, f.sid);
      sendFrame(o, { t: "term_close", sid: f.sid, reason: TAKEN });
    }
    if (!termsOf(ws).includes(f.sid)) setTerms(ws, [...termsOf(ws), f.sid]);
    const { subject: _s, ...rest } = f;
    sendFrame(probe, rest);
  }

  private detach(ws: WebSocket, sid: string): void {
    if (!termsOf(ws).includes(sid)) return;
    const peer = this.peerOf(ws, sid, true);
    if (peer) sendFrame(peer, { t: "term_detach", sid });
    this.drop(ws, sid);
  }

  private drop(ws: WebSocket, sid: string): void {
    const left = termsOf(ws).filter((s) => s !== sid);
    if (left.length !== termsOf(ws).length) setTerms(ws, left);
  }

  // 一端断开: 客户端走了只告诉探针 "脱离" (会话保留); 探针走了告诉客户端稍后接回
  release(ws: WebSocket, att: Attachment): void {
    const probe = isProbe(att);
    for (const sid of att.terms ?? []) {
      const peer = this.peerOf(ws, sid, !probe);
      if (!peer) continue;
      sendFrame(peer, { t: "term_detach", sid, ...(probe ? { reason: DETACH_HOST } : {}) });
      if (probe) this.drop(peer, sid);
    }
  }
}
