import { agentTyping, ctxWorkOf, type AgentBoardEntry, type AgentBoardRoom, type PresenceEntry } from "@hx-aioa/protocol";
import { Emitter } from "./emitter";
import { link } from "./link";
import { duePassed, ResyncGrace } from "./reconnect";

export type Presence = { listening: PresenceEntry[]; typing: PresenceEntry[] };
const EMPTY: Presence = { listening: [], typing: [] };

// 群里谁在听 / 在输入: 只认推送帧, 按 until 到点自己隐藏 (一个本地定时器, 不问服务端)
class PresenceStore {
  readonly changed = new Emitter<void>();
  private map = new Map<string, Presence>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private version = 0;
  // 每条状态第一次收到的时间 (#1490): 条目没带 work.at 时当最后活动; 键含状态与动态, 变了重记
  private seen = new Map<string, number>();
  // 上次重算的时刻: 到点翻超时 (work.due) 的群换新对象, 读本群的界面 (卡头行, 胶囊) 才会重画 (#2403)
  private bumpAt = 0;
  // 新连接 (#17754): 服务端紧接着补此刻有人的群, 其余群视为没人; 不清的话断线期间停下的 Agent 一直挂着进行中, 要刷新才消失。
  // 补帧宽限 (#2403): 不当场清, 补到的换新, 宽限到点还没补到的才清, 免得补帧前那一下卡上读成 已回复
  private readonly grace = new ResyncGrace((chs) => {
    for (const ch of chs) this.map.delete(ch);
    for (const k of this.seen.keys()) if (chs.some((ch) => k.startsWith(`${ch}\n`))) this.seen.delete(k);
    this.bump();
  });

  attach(): () => void {
    const off = link.frames.on((f) => {
      if (f.t === "welcome") return this.grace.start(this.map.keys());
      if (f.t !== "presence" || typeof f.channel !== "string") return;
      this.grace.heard(f.channel);
      this.map.set(f.channel, { listening: list(f.listening), typing: list(f.typing) });
      this.stampSeen(f.channel);
      this.bump();
    });
    return () => {
      off();
      clearTimeout(this.timer);
      this.grace.stop();
      this.map.clear();
      this.seen.clear();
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

  // 跨群此刻在工作的 Agent (#773, 侧栏 进行中): 只读推送帧里 typing 的工作状态, 判定同协议 ctxWorkOf (读写 Agent 自报的处理中没有 work 也算); 快照按版本缓存, 给 useSyncExternalStore
  private workCache: { v: number; list: { channel: string; entry: PresenceEntry }[] } = { v: -1, list: [] };
  working = (): { channel: string; entry: PresenceEntry }[] => {
    if (this.workCache.v === this.version) return this.workCache.list;
    const now = Date.now();
    const list = [...this.map].flatMap(([channel, p]) => p.typing.filter((e) => agentTyping(e) && ctxWorkOf(e, now).state === "working").map((entry) => ({ channel, entry })));
    this.workCache = { v: this.version, list };
    return list;
  };

  // 全局 Agent 状态 (#1490, 切点 ui.shell.agent.board 的入参): 各群的在听与 typing, 每条带第一次收到的时间
  private roomsCache: { v: number; list: AgentBoardRoom[] } = { v: -1, list: [] };
  rooms = (): AgentBoardRoom[] => {
    if (this.roomsCache.v === this.version) return this.roomsCache.list;
    const at = (channel: string) => (e: PresenceEntry): AgentBoardEntry => ({ ...e, seen: this.seen.get(seenKey(channel, e)) ?? Date.now() });
    const list = [...this.map].map(([channel, p]) => ({ channel, listening: p.listening.map(at(channel)), typing: p.typing.map(at(channel)) }));
    this.roomsCache = { v: this.version, list };
    return list;
  };

  private stampSeen(channel: string): void {
    const p = this.map.get(channel);
    const now = Date.now();
    const keep = new Set<string>();
    for (const e of [...(p?.listening ?? []), ...(p?.typing ?? [])]) keep.add(seenKey(channel, e));
    for (const k of this.seen.keys()) if (k.startsWith(`${channel}\n`) && !keep.has(k)) this.seen.delete(k);
    for (const k of keep) if (!this.seen.has(k)) this.seen.set(k, now);
  }

  private bump(): void {
    const now = Date.now();
    let next = Infinity;
    for (const [ch, p] of this.map) {
      const alive = (e: PresenceEntry) => e.until === undefined || e.until > now;
      const q = { listening: p.listening.filter(alive), typing: p.typing.filter(alive) };
      if (q.listening.length !== p.listening.length || q.typing.length !== p.typing.length || duePassed(q.typing, this.bumpAt, now)) this.map.set(ch, q);
      for (const e of [...q.listening, ...q.typing]) if (e.until !== undefined && e.until < next) next = e.until;
      // 桥接 Agent 到截止还在工作中就翻成超时 (#681), 到点也要重画
      for (const e of q.typing) if (e.work?.due !== undefined && e.work.due > now && e.work.due < next) next = e.work.due;
    }
    this.bumpAt = now;
    this.version++;
    this.changed.emit();
    clearTimeout(this.timer);
    if (next < Infinity) this.timer = setTimeout(() => this.bump(), Math.max(50, next - now));
  }
}

const seenKey = (channel: string, e: PresenceEntry): string => [channel, e.id, e.work?.state ?? "", e.work?.live ?? ""].join("\n");

function list(v: unknown): PresenceEntry[] {
  return Array.isArray(v) ? v.filter((e): e is PresenceEntry => typeof e?.id === "string" && typeof e?.name === "string") : [];
}

export const presence = new PresenceStore();
