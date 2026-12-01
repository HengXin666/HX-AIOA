import { PATH_SHELL_TICKET, type DkFrame, type FsFrame, type TermFrame } from "@hx-aioa/protocol";
import { api } from "../core/auth";
import { Emitter } from "../core/emitter";
import { link } from "../core/link";
import { STORAGE_TABS } from "./constants";
import { DkClient } from "./docker";
import { FsClient } from "./fs";
import { TermSession } from "./session";
import { dropTree } from "./tree-state";

export type Tab = { id: string; subject: string; title: string; session: TermSession; fs: FsClient; dk: DkClient };
type Saved = { id: string; subject: string; title: string; sid: string; resume: string };
// 桌面分栏 (#206): split 是右栏的标签 (空表示不分栏), focus 是当前操作的栏 (0 左 1 右); 文件树, 快捷键跟着它
type Snap = { tabs: Tab[]; active: string; split: string; focus: 0 | 1; v: number };
const DEFAULT_SIZE = { cols: 80, rows: 24 };
// 票据 60 秒有效, 留一点余量; 同一主机连开几个标签不必每个都输密码
const TICKET_MARGIN_MS = 5_000;

const rid = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// 终端标签: 跨主机多个, 顺序 / 名字 / 恢复凭证记在 sessionStorage, 刷新后自动接回还活着的会话
class TermTabs {
  readonly changed = new Emitter<void>();
  private snap: Snap = { tabs: [], active: "", split: "", focus: 0, v: 0 };
  private tickets = new Map<string, { ticket: string; exp: number }>();
  private users = 0;
  private offs: (() => void)[] = [];

  snapshot = (): Snap => this.snap;

  // 页面挂载时调用; 首次挂载恢复上次的标签并订阅链路
  attach(): () => void {
    if (this.users++ === 0) {
      this.offs = [link.frames.on((f) => this.route(f as unknown as TermFrame | FsFrame)), link.states.on((s) => this.onLink(s === "online"))];
      if (!this.snap.tabs.length) this.restore();
    }
    return () => {
      if (--this.users === 0) for (const off of this.offs.splice(0)) off();
    };
  }

  // 已有有效票据就不再要密码
  hasTicket(subject: string): boolean {
    const t = this.tickets.get(subject);
    return !!t && t.exp - TICKET_MARGIN_MS > Date.now();
  }

  // 还有效的票据 (Docker 页与终端共用: 同一主机输一次密码, 60 秒内两边都能开)
  validTicket(subject: string): string | null {
    return this.hasTicket(subject) ? this.tickets.get(subject)!.ticket : null;
  }

  async ticket(subject: string, password: string): Promise<void> {
    const t = await api<{ ticket: string; exp: number }>(PATH_SHELL_TICKET, { method: "POST", body: JSON.stringify({ subject, password }) });
    this.tickets.set(subject, t);
  }

  open(subject: string, title: string, size = DEFAULT_SIZE): Tab | null {
    const t = this.tickets.get(subject);
    if (!t || !this.hasTicket(subject)) return null;
    const session = new TermSession({ sid: rid("s"), subject, ticket: t.ticket, ...size });
    const tab = this.add({ id: rid("t"), subject, title, session, fs: new FsClient(session), dk: new DkClient(session) });
    if (link.state === "online") session.start();
    const tabs = [...this.snap.tabs, tab];
    // 分栏且焦点在右栏时, 新标签开在右栏
    this.set(this.snap.split && this.snap.focus === 1 ? { tabs, split: tab.id } : { tabs, active: tab.id });
    return tab;
  }

  close(id: string): void {
    const tab = this.snap.tabs.find((t) => t.id === id);
    if (!tab) return;
    tab.session.close();
    tab.session.dispose();
    tab.fs.failAll("终端已关闭");
    dropTree(id);
    const rest = this.snap.tabs.filter((t) => t.id !== id);
    const i = this.snap.tabs.indexOf(tab);
    const { split } = this.snap;
    // 关掉分栏里的一边: 另一边占满
    if (split && (id === split || id === this.snap.active)) return this.set({ tabs: rest, active: id === split ? this.snap.active : split, split: "", focus: 0 });
    const active = this.snap.active === id ? (rest[Math.min(i, rest.length - 1)]?.id ?? "") : this.snap.active;
    this.set({ tabs: rest, active });
  }

  // 当前操作的标签 (分栏时是获得焦点那一栏的)
  focused(): string {
    return this.snap.focus === 1 && this.snap.split ? this.snap.split : this.snap.active;
  }

  // 点标签: 换掉当前焦点那一栏显示的标签; 点的正是另一栏的标签就把焦点移过去
  select(id: string): void {
    const { active, split, focus } = this.snap;
    if (split && id === (focus === 1 ? active : split)) return this.set({ focus: focus === 1 ? 0 : 1 });
    if (split && focus === 1) return void (split !== id && this.set({ split: id }));
    if (active !== id) this.set({ active: id });
  }

  // 点进某一栏的终端: 焦点跟过去
  focusTab(id: string): void {
    const focus = this.snap.split === id ? 1 : 0;
    if (this.snap.focus !== focus) this.set({ focus });
  }

  // 向右分栏: 右边放下一个标签 (至少两个标签); 再点一次取消
  toggleSplit(): void {
    if (this.snap.split) return this.set({ split: "", focus: 0 });
    const others = this.snap.tabs.filter((t) => t.id !== this.snap.active);
    const i = this.snap.tabs.findIndex((t) => t.id === this.snap.active);
    const next = this.snap.tabs[i + 1] ?? others[0];
    if (next) this.set({ split: next.id, focus: 1 });
  }

  rename(id: string, title: string): void {
    const name = title.trim();
    if (!name) return;
    this.set({ tabs: this.snap.tabs.map((t) => (t.id === id ? { ...t, title: name } : t)) });
  }

  // 拖动排序: 把 from 放到 to 的位置
  move(from: string, to: string): void {
    const tabs = [...this.snap.tabs];
    const a = tabs.findIndex((t) => t.id === from);
    const b = tabs.findIndex((t) => t.id === to);
    if (a < 0 || b < 0 || a === b) return;
    const [x] = tabs.splice(a, 1);
    tabs.splice(b, 0, x!);
    this.set({ tabs });
  }

  private add(tab: Tab): Tab {
    // 恢复凭证变了 (每次接回都换) 或结束了, 都要重存
    tab.session.changed.on(() => {
      if (tab.session.status !== "live") (tab.fs.failAll("终端连接断开"), tab.dk.failAll("终端连接断开"));
      this.persist();
      this.set({});
    });
    return tab;
  }

  private route(f: TermFrame | FsFrame): void {
    if (typeof f.t !== "string" || typeof f.sid !== "string") return;
    const tab = this.snap.tabs.find((t) => t.session.sid === f.sid);
    if (!tab) return;
    if (f.t.startsWith("fs_")) tab.fs.onFrame(f as FsFrame);
    else if (f.t.startsWith("dk_")) tab.dk.onFrame(f as unknown as DkFrame);
    else if (f.t.startsWith("term")) tab.session.onFrame(f as TermFrame);
  }

  private onLink(online: boolean): void {
    for (const t of this.snap.tabs) {
      // 链路刚连上时还在 "opening" 的新会话: 现在才发 term_open
      if (online && t.session.status === "opening" && !t.session.resume) t.session.start();
      else t.session.onLink(online);
    }
  }

  private restore(): void {
    let saved: Saved[] = [];
    try {
      saved = JSON.parse(sessionStorage.getItem(STORAGE_TABS) ?? "[]") as Saved[];
    } catch {
      saved = [];
    }
    const tabs = saved
      .filter((s) => s.sid && s.resume && s.subject)
      .map((s) => {
        const session = new TermSession({ sid: s.sid, subject: s.subject, resume: s.resume, ...DEFAULT_SIZE });
        session.status = "reconnecting";
        return this.add({ id: s.id, subject: s.subject, title: s.title, session, fs: new FsClient(session), dk: new DkClient(session) });
      });
    if (!tabs.length) return;
    this.snap = { ...this.snap, tabs, active: tabs[0]!.id, v: this.snap.v + 1 };
    // 新页面的终端是空的: 从 0 接回, 让探针把缓冲整段补发 (链路还没连上时由 onLink 接回, seq 本来就是 0)
    if (link.state === "online") tabs.forEach((t) => t.session.attach(0));
  }

  private persist(): void {
    const saved: Saved[] = this.snap.tabs
      .filter((t) => t.session.status !== "closed" && t.session.resume)
      .map((t) => ({ id: t.id, subject: t.subject, title: t.title, sid: t.session.sid, resume: t.session.resume }));
    sessionStorage.setItem(STORAGE_TABS, JSON.stringify(saved));
  }

  private set(p: Partial<Snap>): void {
    this.snap = { ...this.snap, ...p, v: this.snap.v + 1 };
    this.persist();
    this.changed.emit();
  }
}

export const termTabs = new TermTabs();
