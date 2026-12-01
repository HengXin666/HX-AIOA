import { TERM_KIND_DK, type DkFrame, type TermFrame } from "@hx-aioa/protocol";
import { Emitter } from "../core/emitter";
import { link } from "../core/link";
import { STORAGE_DK } from "./constants";
import { DkClient } from "./docker";
import { TermSession } from "./session";
import { termTabs } from "./tabs";

// Docker 页 (#206) 的连接: 每台主机一个 kind = "dk" 的会话 (探针不开 pty), 门槛与终端相同 (票据与终端页共用)。
// 恢复凭证记在 sessionStorage, 刷新或回到页面时免密码接回; 会话在探针上脱离超过保留时长才结束。
export type DkConn = { subject: string; session: TermSession; dk: DkClient };
type Saved = { subject: string; sid: string; resume: string };
const SIZE = { cols: 80, rows: 24 };

const rid = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

class DockerHosts {
  readonly changed = new Emitter<void>();
  private conns = new Map<string, DkConn>();
  private users = 0;
  private offs: (() => void)[] = [];
  private v = 0;

  version = (): number => this.v;

  // 页面挂载时调用: 订阅链路, 首次恢复上次的会话
  attach(): () => void {
    if (this.users++ === 0) {
      this.offs = [link.frames.on((f) => this.route(f as unknown as TermFrame | DkFrame)), link.states.on((s) => this.onLink(s === "online"))];
      if (!this.conns.size) this.restore();
    }
    return () => {
      if (--this.users === 0) for (const off of this.offs.splice(0)) off();
    };
  }

  // 结束了的也给 (页面要显示原因, 如票据过期, 探针太旧)
  get(subject: string): DkConn | undefined {
    return this.conns.get(subject);
  }

  // 用终端页同一张票据开 (没有就返回 false, 页面先要密码)
  open(subject: string): boolean {
    const ticket = termTabs.validTicket(subject);
    if (!ticket) return false;
    this.drop(subject);
    const session = new TermSession({ sid: rid(), subject, ticket, kind: TERM_KIND_DK, ...SIZE });
    this.add({ subject, session, dk: new DkClient(session) });
    if (link.state === "online") session.start();
    return true;
  }

  private drop(subject: string): void {
    const old = this.conns.get(subject);
    if (!old) return;
    old.session.close("重新连接");
    old.session.dispose();
    old.dk.failAll("已重新连接");
    this.conns.delete(subject);
  }

  private add(c: DkConn): void {
    this.conns.set(c.subject, c);
    c.session.changed.on(() => {
      if (c.session.status !== "live") c.dk.failAll(c.session.reason || "连接断开");
      this.persist();
      this.bump();
    });
    this.persist();
    this.bump();
  }

  private route(f: TermFrame | DkFrame): void {
    if (typeof f.t !== "string" || typeof f.sid !== "string") return;
    for (const c of this.conns.values()) {
      if (c.session.sid !== f.sid) continue;
      if (f.t.startsWith("dk_")) c.dk.onFrame(f as DkFrame);
      else if (f.t.startsWith("term")) c.session.onFrame(f as TermFrame);
    }
  }

  private onLink(online: boolean): void {
    for (const c of this.conns.values()) {
      if (online && c.session.status === "opening" && !c.session.resume) c.session.start();
      else c.session.onLink(online);
    }
  }

  private restore(): void {
    let saved: Saved[] = [];
    try {
      saved = JSON.parse(sessionStorage.getItem(STORAGE_DK) ?? "[]") as Saved[];
    } catch {
      saved = [];
    }
    for (const s of saved.filter((x) => x.sid && x.resume && x.subject)) {
      const session = new TermSession({ sid: s.sid, subject: s.subject, resume: s.resume, kind: TERM_KIND_DK, ...SIZE });
      session.status = "reconnecting";
      this.add({ subject: s.subject, session, dk: new DkClient(session) });
      if (link.state === "online") session.attach(0);
    }
  }

  private persist(): void {
    const saved: Saved[] = [...this.conns.values()].filter((c) => c.session.status !== "closed" && c.session.resume).map((c) => ({ subject: c.subject, sid: c.session.sid, resume: c.session.resume }));
    sessionStorage.setItem(STORAGE_DK, JSON.stringify(saved));
  }

  private bump(): void {
    this.v += 1;
    this.changed.emit();
  }
}

export const dockerHosts = new DockerHosts();
