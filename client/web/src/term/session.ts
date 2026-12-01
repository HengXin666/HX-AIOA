import { TERM_ACK_EVERY, type TermFrame, type TermKind } from "@hx-aioa/protocol";
import { Emitter } from "../core/emitter";
import { link } from "../core/link";
import { b64ToBytes, takeNew, textToB64 } from "./codec";
import { ACK_EVERY_MS, ATTACH_RETRY_MAX_MS, ATTACH_RETRY_MIN_MS, ATTACH_TIMEOUT_MS, GIVE_UP_MS, QUEUE_MAX, TXT_OLD_PROBE, TXT_TRUNC } from "./constants";

export type TermStatus = "opening" | "live" | "reconnecting" | "closed";
// 帧走哪条线: 默认 Hub 长连接 (core/link); 工作台终端换成主机直连 (agentgui/term-link)
export type TermTransport = { write(f: TermFrame): boolean; online(): boolean };
const HUB: TermTransport = { write: (f) => link.write(f), online: () => link.state === "online" };
// fresh: 没有票据也开新会话 (直连由设备签名鉴权)
// kind: "dk" 是 Docker 页的会话 (#206), 探针不开 pty, 只挂 dk_* 帧
export type SessionInit = { sid: string; subject: string; cols: number; rows: number; ticket?: string; resume?: string; cwd?: string; fresh?: boolean; transport?: TermTransport; kind?: TermKind };
// 接回时探针换了几次凭证都没回 ready: 多半是不认 term_attach 的旧探针
const OLD_PROBE_TRIES = 3;

// 一个终端会话: 开 / 接回 / 断线排队 / 按序号去重 / 定时确认。链路本身 (重连, 心跳) 在 core/link
export class TermSession {
  readonly sid: string;
  readonly subject: string;
  readonly output = new Emitter<Uint8Array>();
  readonly changed = new Emitter<void>();
  status: TermStatus = "opening";
  reason = "";
  resume = "";
  // 已收到的输出字节数 = 下一块应有的序号
  seq = 0;
  private acked = 0;
  private ackTimer = 0;
  private retryTimer = 0;
  private waitTimer = 0;
  private retry = ATTACH_RETRY_MIN_MS;
  private tries = 0;
  // 已发出 term_attach 还没回: 不再重复发 (凭证每次接回都会换, 重复发会用掉同一张)
  private attaching = false;
  private lostAt = 0;
  private queue: string[] = [];
  private queued = 0;
  private cols: number;
  private rows: number;

  constructor(private readonly init: SessionInit) {
    this.sid = init.sid;
    this.subject = init.subject;
    this.cols = init.cols;
    this.rows = init.rows;
    this.resume = init.resume ?? "";
  }

  start(): void {
    if (this.init.ticket || (this.init.fresh && !this.resume)) {
      const { ticket, cwd, kind } = this.init;
      this.write({ t: "term_open", sid: this.sid, subject: this.subject, ...(ticket ? { ticket } : {}), cols: this.cols, rows: this.rows, ...(cwd ? { cwd } : {}), ...(kind ? { kind } : {}) });
      this.arm();
    } else this.attach();
  }

  get live(): boolean {
    return this.status === "live";
  }

  onFrame(f: TermFrame): void {
    if (f.sid !== this.sid || this.status === "closed") return;
    switch (f.t) {
      case "term_ready":
        return this.ready(f.resume, f.from, f.trunc === true);
      case "term":
        return this.data(f.d, f.seq);
      case "term_detach":
        return this.lost(f.reason ?? "");
      case "term_close":
        return this.end(f.reason ?? "已关闭");
    }
  }

  // 链路断开 / 恢复 (core/link 的状态)
  onLink(online: boolean): void {
    if (this.status === "closed") return;
    if (!online) return this.lost("");
    if (this.status === "reconnecting" && this.resume && !this.attaching) this.attach();
  }

  input(data: string): void {
    if (this.status === "closed") return;
    const d = textToB64(data);
    if (this.live && this.write({ t: "term", sid: this.sid, d })) return;
    this.queue.push(d);
    this.queued += d.length;
    while (this.queued > QUEUE_MAX && this.queue.length > 1) this.queued -= this.queue.shift()!.length;
  }

  resize(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    if (this.live) this.write({ t: "term_resize", sid: this.sid, cols, rows });
  }

  close(reason = "用户关闭"): void {
    if (this.status !== "closed") this.write({ t: "term_close", sid: this.sid, reason });
    this.end(reason);
  }

  // 刷新页面后新的终端是空白的: 从 0 接回, 让探针把缓冲整段补回来
  attach(from = this.seq): void {
    if (!this.resume) return this.end("没有恢复凭证");
    clearTimeout(this.retryTimer);
    this.attaching = true;
    this.write({ t: "term_attach", sid: this.sid, subject: this.subject, resume: this.resume, from, cols: this.cols, rows: this.rows });
    this.arm();
  }

  dispose(): void {
    for (const t of [this.ackTimer, this.retryTimer, this.waitTimer]) clearTimeout(t);
  }

  private online(): boolean {
    return (this.init.transport ?? HUB).online();
  }

  private write(f: TermFrame): boolean {
    return (this.init.transport ?? HUB).write(f);
  }

  // 等 ready 超时: 再试 (退避), 连续几次都没回多半是旧探针
  private arm(): void {
    clearTimeout(this.waitTimer);
    this.waitTimer = window.setTimeout(() => {
      if (this.live || this.status === "closed") return;
      if (!this.resume) return this.end("打开超时, 主机没有响应");
      if (++this.tries >= OLD_PROBE_TRIES && this.online()) return this.end(TXT_OLD_PROBE);
      this.lost("");
    }, ATTACH_TIMEOUT_MS);
  }

  private ready(resume: string | undefined, from: number | undefined, trunc: boolean): void {
    clearTimeout(this.waitTimer);
    this.attaching = false;
    if (resume) this.resume = resume;
    // 补发的起点: 已收到的之后 (或刷新后的 0); trunc 说明中间有一段被缓冲覆盖了
    if (from !== undefined) {
      if (trunc && this.seq > 0) this.output.emit(new TextEncoder().encode(`\r\n\x1b[2m[${TXT_TRUNC}]\x1b[0m\r\n`));
      // 比已收到的还早 (同一会话的两次接回回包都到了): 不退回, 重复的字节由 data() 按序号丢掉
      this.seq = Math.max(this.seq, from);
      this.acked = this.seq;
    }
    this.status = "live";
    this.reason = "";
    this.retry = ATTACH_RETRY_MIN_MS;
    this.tries = 0;
    this.lostAt = 0;
    const q = this.queue.splice(0);
    this.queued = 0;
    for (const d of q) this.write({ t: "term", sid: this.sid, d });
    this.changed.emit();
  }

  private data(d: string, seq: number | undefined): void {
    let bytes = b64ToBytes(d);
    if (seq !== undefined) {
      const { skip } = takeNew(this.seq, seq, bytes.length);
      if (skip >= bytes.length) return;
      bytes = bytes.subarray(skip);
      this.seq = Math.max(this.seq, seq) + bytes.length;
    } else this.seq += bytes.length;
    this.output.emit(bytes);
    if (this.seq - this.acked >= TERM_ACK_EVERY) this.ack();
    else if (!this.ackTimer) this.ackTimer = window.setTimeout(() => this.ack(), ACK_EVERY_MS);
  }

  private ack(): void {
    clearTimeout(this.ackTimer);
    this.ackTimer = 0;
    if (this.seq > this.acked && this.write({ t: "term_ack", sid: this.sid, seq: this.seq })) this.acked = this.seq;
  }

  // 断了: 显示重连中, 链路在线时按退避重试接回; 断开太久就放弃 (探针那边也已结束)
  private lost(reason: string): void {
    if (this.status === "closed") return;
    clearTimeout(this.waitTimer);
    this.attaching = false;
    const was = this.status;
    this.status = "reconnecting";
    this.reason = reason;
    if (!this.lostAt) this.lostAt = Date.now();
    if (Date.now() - this.lostAt > GIVE_UP_MS) return this.end("断开太久, 会话已结束");
    clearTimeout(this.retryTimer);
    if (this.online() && this.resume) {
      this.retryTimer = window.setTimeout(() => this.attach(), this.retry);
      this.retry = Math.min(this.retry * 2, ATTACH_RETRY_MAX_MS);
    }
    if (was !== "reconnecting") this.changed.emit();
  }

  private end(reason: string): void {
    if (this.status === "closed") return;
    this.dispose();
    this.status = "closed";
    this.reason = reason;
    this.output.emit(new TextEncoder().encode(`\r\n\x1b[2m[${reason}]\x1b[0m\r\n`));
    this.changed.emit();
  }
}
