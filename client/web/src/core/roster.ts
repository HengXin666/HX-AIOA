import { MEMBERS_MAX_LIMIT, PATH_CHAT_MEMBERS, QUERY_CURSOR, QUERY_LIMIT, type ChatSyncFrame, type RoomMember, type RoomMembers } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { api, authChanged, currentUser, fill } from "./auth";
import { cacheGet, cachePut } from "./cache";
import { Emitter } from "./emitter";
import { link } from "./link";
import { applyRoster, rosterDrifted, rosterFrom, rosterList, type Roster } from "./roster-model";

// 群成员本地完整名单 (#1295, @ 选择器用): 第一次用时分页取全并存 IndexedDB, 之后只按 chat_sync 帧里的 roster 增删改;
// 帧里人数对不上或断线重连后才整份重取, 选择器里的过滤与滚动都在本地算, 不再按输入去查服务端
const MAX_PAGES = 50;
const RETRY_MS = 30_000;
type Room = { roster: Roster; list: RoomMember[]; fresh: boolean };

class RosterStore {
  private readonly rooms = new Map<string, Room>();
  private readonly loading = new Set<string>();
  private readonly failedAt = new Map<string, number>();
  private started = false;
  private version = 0;
  readonly changed = new Emitter<void>();

  snapshot = (): number => this.version;

  /** 这个群的完整名单; 没读过时开始读 (先出本机缓存), undefined 是还没有任何数据。 */
  list(channel: string): RoomMember[] | undefined {
    this.start();
    const room = this.rooms.get(channel);
    if (!room?.fresh) void this.load(channel);
    return room?.list;
  }

  private key = (channel: string) => `u:${currentUser()?.id ?? ""}:roster:${channel}`;

  private set(channel: string, roster: Roster, fresh: boolean): void {
    this.rooms.set(channel, { roster, list: rosterList(roster), fresh });
    this.version++;
    this.changed.emit();
  }

  private save(channel: string): void {
    const room = this.rooms.get(channel);
    if (room) void cachePut(this.key(channel), room.list);
  }

  private async load(channel: string): Promise<void> {
    if (this.loading.has(channel) || Date.now() - (this.failedAt.get(channel) ?? 0) < RETRY_MS) return;
    this.loading.add(channel);
    try {
      if (!this.rooms.has(channel)) {
        const cached = await cacheGet<RoomMember[]>(this.key(channel));
        if (cached && !this.rooms.has(channel)) this.set(channel, rosterFrom(cached), false);
      }
      const all: RoomMember[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < MAX_PAGES; i++) {
        const q = `${QUERY_LIMIT}=${MEMBERS_MAX_LIMIT}${cursor ? `&${QUERY_CURSOR}=${encodeURIComponent(cursor)}` : ""}`;
        const r = await api<RoomMembers>(`${fill(PATH_CHAT_MEMBERS, channel)}?${q}`);
        all.push(...(r?.members ?? []));
        cursor = r?.next;
        if (!cursor) break;
      }
      this.failedAt.delete(channel);
      this.set(channel, rosterFrom(all), true);
      this.save(channel);
    } catch {
      // 读不到: 留着缓存里的, 过一会儿再试
      this.failedAt.set(channel, Date.now());
      if (!this.rooms.has(channel)) this.set(channel, new Map(), false);
    } finally {
      this.loading.delete(channel);
    }
  }

  private start(): void {
    if (this.started) return;
    this.started = true;
    link.frames.on((raw) => {
      if (raw.t !== "chat_sync" || raw.topic !== "chats") return;
      const f = raw as unknown as ChatSyncFrame;
      if (typeof f.channel !== "string") return this.staleAll();
      const room = this.rooms.get(f.channel);
      if (!room) return;
      // 不带资料: 我被移出或群没了
      if (!f.chat) {
        this.rooms.delete(f.channel);
        this.version++;
        return this.changed.emit();
      }
      const roster = f.roster ? applyRoster(room.roster, f.roster) : room.roster;
      const drifted = room.fresh && rosterDrifted(roster, f.chat.members);
      if (f.roster || drifted) {
        this.set(f.channel, roster, room.fresh && !drifted);
        this.save(f.channel);
      }
    });
    // 断线期间的增量收不到: 重连后下次用时整份重取
    let wasOff = false;
    link.states.on((s) => {
      if (s === "offline") wasOff = true;
      if (s === "online" && wasOff) {
        wasOff = false;
        this.staleAll();
      }
    });
    authChanged.on(() => {
      this.rooms.clear();
      this.version++;
      this.changed.emit();
    });
  }

  private staleAll(): void {
    for (const [ch, room] of this.rooms) this.rooms.set(ch, { ...room, fresh: false });
    this.version++;
    this.changed.emit();
  }

  /** 假数据与测试直接塞一份。 */
  seed(channel: string, members: RoomMember[]): void {
    this.start();
    this.set(channel, rosterFrom(members), true);
  }
}

export const roster = new RosterStore();

/** 群的完整成员名单, 随 WebSocket 增删改; active 为 false 时不触发读取。 */
export function useRoster(channel: string, active = true): RoomMember[] | undefined {
  useSyncExternalStore((fn) => roster.changed.on(fn), roster.snapshot);
  const list = active && channel ? roster.list(channel) : undefined;
  return list;
}
