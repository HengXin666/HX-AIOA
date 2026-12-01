import type { TermFrame } from "@hx-aioa/protocol";
import { Emitter } from "../core/emitter";
import { TermSession, type TermTransport } from "../term/session";
import { STORAGE_AG_TERMS, TXT_TERM_NO_ATTACH } from "./constants";
import type { HostConn } from "./conn";

// 工作台终端的线路 (#126): 与终端页同一个 TermSession (断线接回, 序号去重, term_ack 流控), 帧走主机直连而不是 Hub
// 新探针 (caps.termAttach): term_* 帧原样装进 term_frame, term_open 带上 Agent 会话 id (探针按它定 cwd)
// 旧探针: 翻成 hx term/* (没有接回: 直连断开即结束)
// 标签的 sid 与恢复凭证按 主机 + Agent 会话 记在 sessionStorage: 离开会话或刷新后回来接着用
type Saved = { sid: string; resume: string };
const DEFAULT_SIZE = { cols: 80, rows: 24 };
const rid = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export class AgentTermLink {
  readonly changed = new Emitter<void>();
  private list: TermSession[] = [];
  private started = new Set<string>();
  private tids = new Map<string, string>();
  private offs: (() => void)[] = [];
  private ready: boolean;
  // 抽屉第一次打开前不动: 接回补发的输出要等终端挂上才收得到
  private shown = false;
  readonly transport: TermTransport;

  constructor(
    private readonly c: HostConn,
    private readonly asid: string,
  ) {
    this.ready = c.snapshot().state === "ready";
    this.transport = { write: (f) => this.write(f), online: () => this.c.snapshot().state === "ready" };
    this.offs.push(
      c.termFrames.on((f) => this.find(f.sid)?.onFrame(f)),
      c.term.on((ev) => {
        const sid = [...this.tids].find(([, tid]) => tid === ev.tid)?.[0];
        if (!sid) return;
        if (ev.d) this.find(sid)?.onFrame({ t: "term", sid, d: ev.d });
        if (ev.exit !== undefined) this.find(sid)?.onFrame({ t: "term_close", sid, reason: ev.exit });
      }),
      c.changed.on(() => this.onState()),
    );
    for (const s of this.load()) this.add(new TermSession({ sid: s.sid, subject: c.host, resume: s.resume, ...DEFAULT_SIZE, transport: this.transport }), true);
  }

  sessions = (): TermSession[] => this.list;

  show(): void {
    if (this.shown) return;
    this.shown = true;
    if (this.ready) for (const s of this.list) this.start(s);
  }

  open(): TermSession {
    return this.add(new TermSession({ sid: rid(), subject: this.c.host, fresh: true, ...DEFAULT_SIZE, transport: this.transport }));
  }

  close(s: TermSession): void {
    s.close();
    this.remove(s);
  }

  // 离开会话: 只脱离, 探针保留到它的保留时长; 旧探针没有接回, 直接关
  dispose(): void {
    for (const s of this.list) {
      if (s.status === "closed") continue;
      if (this.legacy()) s.close("离开会话");
      else this.transport.write({ t: "term_detach", sid: s.sid });
      s.dispose();
    }
    this.save();
    for (const off of this.offs.splice(0)) off();
  }

  // restored: 上次留下的; 接回不成 (探针已结束它) 就悄悄去掉, 不留一个划掉的标签
  private add(s: TermSession, restored = false): TermSession {
    this.list = [...this.list, s];
    let live = false;
    this.offs.push(
      s.changed.on(() => {
        live ||= s.live;
        if (restored && !live && s.status === "closed") return this.remove(s);
        this.save();
        this.changed.emit();
      }),
    );
    if (this.ready) this.start(s);
    this.save();
    this.changed.emit();
    return s;
  }

  private remove(s: TermSession): void {
    this.list = this.list.filter((x) => x !== s);
    this.tids.delete(s.sid);
    this.save();
    this.changed.emit();
  }

  private start(s: TermSession): void {
    if (!this.shown || this.started.has(s.sid)) return;
    this.started.add(s.sid);
    s.start();
  }

  private onState(): void {
    const ready = this.c.snapshot().state === "ready";
    if (ready === this.ready) return;
    this.ready = ready;
    for (const s of this.list) {
      if (!this.started.has(s.sid)) {
        if (ready) this.start(s);
        continue;
      }
      // 旧探针断开就结束了, 别挂在 "重连中"
      if (!ready && this.legacy() && this.tids.has(s.sid)) s.onFrame({ t: "term_close", sid: s.sid, reason: "连接断开" });
      else s.onLink(ready);
    }
  }

  private find(sid: string): TermSession | undefined {
    return this.list.find((s) => s.sid === sid);
  }

  private legacy(): boolean {
    return !this.c.snapshot().caps?.termAttach;
  }

  private write(f: TermFrame): boolean {
    if (this.c.snapshot().state !== "ready") return false;
    if (!this.legacy()) return this.c.sendTerm(f.t === "term_open" ? { ...f, asid: this.asid } : f);
    const tid = this.tids.get(f.sid);
    const back = (r: TermFrame) => this.find(f.sid)?.onFrame(r);
    const call = (m: string, p: object) => void this.c.hx(m, p).catch(() => undefined);
    switch (f.t) {
      case "term_open":
        void this.c
          .hx<{ tid: string }>("term/open", { sid: this.asid, cols: f.cols, rows: f.rows })
          .then((r) => (this.tids.set(f.sid, r.tid), back({ t: "term_ready", sid: f.sid, from: 0 })))
          .catch((e: Error) => back({ t: "term_close", sid: f.sid, reason: e.message }));
        return true;
      case "term_attach":
        back({ t: "term_close", sid: f.sid, reason: TXT_TERM_NO_ATTACH });
        return true;
      case "term":
        if (tid) call("term/write", { tid, d: f.d });
        return true;
      case "term_resize":
        if (tid) call("term/resize", { tid, cols: f.cols, rows: f.rows });
        return true;
      case "term_close":
        if (tid) call("term/close", { tid });
        this.tids.delete(f.sid);
        return true;
      default:
        return true;
    }
  }

  private key(): string {
    return `${STORAGE_AG_TERMS}.${this.c.host}.${this.asid}`;
  }

  private load(): Saved[] {
    try {
      const v = JSON.parse(sessionStorage.getItem(this.key()) ?? "[]") as Saved[];
      return Array.isArray(v) ? v.filter((x) => typeof x?.sid === "string" && typeof x.resume === "string" && x.resume) : [];
    } catch {
      return [];
    }
  }

  // 只记新探针上还活着的: 旧探针没有接回, 关掉的也不留; 还没连上 (不知道探针新旧) 时不动
  private save(): void {
    if (!this.c.snapshot().caps) return;
    const keep = this.legacy() ? [] : this.list.filter((s) => s.status !== "closed" && s.resume).map((s) => ({ sid: s.sid, resume: s.resume }));
    if (keep.length) sessionStorage.setItem(this.key(), JSON.stringify(keep));
    else sessionStorage.removeItem(this.key());
  }
}
