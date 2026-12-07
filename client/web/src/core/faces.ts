import { CHAT_SYNC_FACES, MEMBERS_MAX_LIMIT, PATH_CHAT_MEMBERS, PATH_SENDER, PATH_SENDERS, QUERY_CURSOR, QUERY_LIMIT, USER_SOURCE_PREFIX, type RoomMembers, type SenderMeta, type SenderPatch } from "@hx-aioa/protocol";
import { api, authChanged, currentUser, fill } from "./auth";
import type { Message } from "./chats";
import { Emitter } from "./emitter";
import { link } from "./link";

// 一个群最多翻几页成员 (与安卓 GroupRoomPage MENTION_PAGES 同量级), 再大的群只认前面这些人的头像
const ROOM_PAGES = 20;

// 头像来源 (对照安卓 Senders.kt / Avatars.kt, #462): 主人给发送者设的图 > 账号上的头像 (自己是 currentUser, 别人从群成员页记下) > KitAvatar 的中性人形
class Faces {
  readonly changed = new Emitter<void>();
  version = 0;
  private senders = new Map<string, SenderMeta>();
  private members = new Map<string, string>();
  // 群 -> 记下成员头像时的群资料版本; 有人进群或改头像版本会变, 再取一遍
  private loadedRooms = new Map<string, number>();
  private started = false;

  attach(): () => void {
    const offAuth = authChanged.on((u) => {
      if (!u) this.reset();
      else this.start();
    });
    const offFrames = link.frames.on((f) => {
      if (f.t === "chat_sync" && f.topic === "senders") void this.loadSenders();
      if (f.t === "chat_sync" && f.topic === CHAT_SYNC_FACES) this.learn(f.faces as Record<string, string> | undefined);
    });
    if (currentUser()) this.start();
    return () => {
      offAuth();
      offFrames();
    };
  }

  // 自己的头像 id: 只认账号上的 (旧版设置里那张由服务端启动时搬到账号上)
  me(): string | undefined {
    return currentUser()?.avatar;
  }

  /** 一个人的头像 id: 自己读账号, 别人读记下的群成员资料。 */
  person(uid: string): string | undefined {
    return uid === currentUser()?.id ? this.me() : this.members.get(uid);
  }

  sender(sid: string): SenderMeta | undefined {
    return this.senders.get(sid);
  }

  // 登记过的系统发送者与群 Agent (#128 #139), 已移出的 Agent 不列
  list(): SenderMeta[] {
    return [...this.senders.values()].filter((s) => !s.gone);
  }

  /** 主人改发送者的名字与头像 (所有群一起换, 别的设备经 chat_sync 跟上); null 恢复默认。 */
  async patchSender(sid: string, p: SenderPatch): Promise<void> {
    await api(fill(PATH_SENDER, sid), { method: "PATCH", body: JSON.stringify(p) });
    await this.loadSenders();
  }

  refresh(): Promise<void> {
    return this.loadSenders();
  }

  // 一条消息的发送者头像 id
  of(m: Message): string | undefined {
    const s = this.senders.get(m.source.id);
    if (s?.avatar) return s.avatar;
    const uid = m.by ?? (m.source.id.startsWith(USER_SOURCE_PREFIX) ? m.source.id.slice(USER_SOURCE_PREFIX.length) : undefined);
    return uid ? this.person(uid) : undefined;
  }

  name(m: Message): string {
    return this.senders.get(m.source.id)?.alias ?? m.source.name;
  }

  // 多人群打开时按页取全群成员, 记下真人头像; 群资料版本没变不重取
  room(channel: string, updated = 0): void {
    if (this.loadedRooms.get(channel) === updated) return;
    this.loadedRooms.set(channel, updated);
    void this.loadRoom(channel).catch(() => this.loadedRooms.delete(channel));
  }

  private async loadRoom(channel: string): Promise<void> {
    let cursor: string | undefined;
    for (let i = 0; i < ROOM_PAGES; i++) {
      const q = `${QUERY_LIMIT}=${MEMBERS_MAX_LIMIT}${cursor ? `&${QUERY_CURSOR}=${encodeURIComponent(cursor)}` : ""}`;
      const r = await api<RoomMembers>(`${fill(PATH_CHAT_MEMBERS, channel)}?${q}`);
      this.learn(Object.fromEntries((r?.members ?? []).map((m) => [m.id, m.avatar ?? ""])));
      cursor = r?.next;
      if (!cursor) return;
    }
  }

  // uid -> 头像 id, 空串是没头像; 来自群成员页或换头像时服务端推的 faces 帧 (#468)
  private learn(faces: Record<string, string> = {}): void {
    for (const [uid, id] of Object.entries(faces)) {
      if (id) this.members.set(uid, id);
      else this.members.delete(uid);
    }
    this.bump();
  }

  private start(): void {
    if (this.started) return;
    this.started = true;
    void this.loadSenders();
  }

  private async loadSenders(): Promise<void> {
    const r = await api<{ senders: SenderMeta[] }>(PATH_SENDERS).catch(() => null);
    if (!r) return;
    this.senders = new Map(r.senders.map((s) => [s.sid, s]));
    this.bump();
  }

  private bump(): void {
    this.version++;
    this.changed.emit();
  }

  private reset(): void {
    this.started = false;
    this.senders.clear();
    this.members.clear();
    this.loadedRooms.clear();
    this.bump();
  }
}

export const faces = new Faces();
