import { ctxWorkOf, type PresenceEntry } from "@hx-aioa/protocol";
import { Emitter } from "./emitter";
import { link } from "./link";

export type Presence = { listening: PresenceEntry[]; typing: PresenceEntry[] };
const EMPTY: Presence = { listening: [], typing: [] };

// 群里谁在听 / 在输入: 只认推送帧, 按 until 到点自己隐藏 (一个本地定时器, 不问服务端)
class PresenceStore {
  readonly changed = new Emitter<void>();
  private map = new Map<string, Presence>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private version = 0;

  attach(): () => void {
    const off = link.frames.on((f) => {
      // 新连接 (#17754): 服务端紧接着补此刻有人的群, 其余群视为没人; 不清的话断线期间停下的 Agent 一直挂着进行中, 要刷新才消失
      if (f.t === "welcome") {
        if (!this.map.size) return;
        this.map.clear();
        return this.bump();
      }
      if (f.t !== "presence" || typeof f.channel !== "string") return;
      this.map.set(f.channel, { listening: list(f.listening), typing: list(f.typing) });
      this.bump();
    });
    return () => {
      off();
      clearTimeout(this.timer);
      this.map.clear();
    };
  }

  get = (channel: string): Presence => {
    const p = this.map.get(channel);
    if (!p) return EMPTY;
    return p;
  };

  stamp = (): number => this.version;

  // 移出群 (#773) 后马上从本群的在听 / 工作中里去掉它, 不等服务端下一帧
  drop = (channel: string, id: string): void => {
    const p = this.map.get(channel);
    if (!p) return;
    this.map.set(channel, { listening: p.listening.filter((e) => e.id !== id), typing: p.typing.filter((e) => e.id !== id) });
    this.bump();
  };

  // 跨群此刻在工作的 Agent (#773, 侧栏左下角的全局进度): 只读推送帧里 typing 的工作状态; 快照按版本缓存, 给 useSyncExternalStore
  private workCache: { v: number; list: { channel: string; entry: PresenceEntry }[] } = { v: -1, list: [] };
  working = (): { channel: string; entry: PresenceEntry }[] => {
    if (this.workCache.v === this.version) return this.workCache.list;
    const now = Date.now();
    const list = [...this.map].flatMap(([channel, p]) => p.typing.filter((e) => e.work && ctxWorkOf(e, now).state === "working").map((entry) => ({ channel, entry })));
    this.workCache = { v: this.version, list };
    return list;
  };

  private bump(): void {
    const now = Date.now();
    let next = Infinity;
    for (const [ch, p] of this.map) {
      const alive = (e: PresenceEntry) => e.until === undefined || e.until > now;
      const q = { listening: p.listening.filter(alive), typing: p.typing.filter(alive) };
      if (q.listening.length !== p.listening.length || q.typing.length !== p.typing.length) this.map.set(ch, q);
      for (const e of [...q.listening, ...q.typing]) if (e.until !== undefined && e.until < next) next = e.until;
      // 桥接 Agent 到截止还在工作中就翻成超时 (#681), 到点也要重画
      for (const e of q.typing) if (e.work?.due !== undefined && e.work.due > now && e.work.due < next) next = e.work.due;
    }
    this.version++;
    this.changed.emit();
    clearTimeout(this.timer);
    if (next < Infinity) this.timer = setTimeout(() => this.bump(), Math.max(50, next - now));
  }
}

function list(v: unknown): PresenceEntry[] {
  return Array.isArray(v) ? v.filter((e): e is PresenceEntry => typeof e?.id === "string" && typeof e?.name === "string") : [];
}

export const presence = new PresenceStore();
