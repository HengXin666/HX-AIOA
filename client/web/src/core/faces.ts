import { CHAT_SYNC_AVATARS, CHAT_SYNC_FACES, MEMBERS_MAX_LIMIT, PATH_CHAT_MEMBERS, PATH_SENDER, PATH_SENDERS, PATH_USER_FACES, QUERY_CURSOR, QUERY_IDS, QUERY_LIMIT, USER_FACES_MAX, USER_SOURCE_PREFIX, type RoomMembers, type SenderMeta, type SenderPatch, type UserFaces } from "@hx-aioa/protocol";
import { api, authChanged, currentUser, fill } from "./auth";
import type { Message } from "./chats";
import { Emitter } from "./emitter";
import { link } from "./link";

// 一个群最多翻几页成员 (与安卓 GroupRoomPage MENTION_PAGES 同量级), 再大的群只认前面这些人的头像
const ROOM_PAGES = 20;
// 同一屏的头像差不多同时要, 等这么久凑成一批问 users/faces (与安卓 UserFaces 同)
const GATHER_MS = 60;

// 头像来源 (对照安卓 Senders.kt / UserFaces.kt, #462 #469): 主人给发送者设的图 > 账号上的头像 (自己是 currentUser, 别人从群成员页记下, 都没有按批问服务端) > KitAvatar 的中性人形
class Faces {
  readonly changed = new Emitter<void>();
  version = 0;
  private senders = new Map<string, SenderMeta>();
  private members = new Map<string, string>();
  // 群 -> 记下成员头像时的群资料版本; 有人进群或改头像版本会变, 再取一遍
  private loadedRooms = new Map<string, number>();
  // 问过 users/faces 的 uid (没头像的人不反复问), 与等着凑批的
  private asked = new Set<string>();
  private queue = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private started = false;

  attach(): () => void {
    const offAuth = authChanged.on((u) => {
      if (!u) this.reset();
      else this.start();
    });
    const offFrames = link.frames.on((f) => {
      // 头像统一 (#2123): 换了头像或默认包, 发送者的 shown 跟着换
      if (f.t === "chat_sync" && (f.topic === "senders" || f.topic === CHAT_SYNC_AVATARS)) void this.loadSenders();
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

  /** 一个人的头像 id: 自己读账号, 别人读记下的群成员资料; 都没记下就排进下一批问服务端, 回来后 changed 通知重画。画人一律经 PersonAvatar。 */
  person(uid: string): string | undefined {
    if (uid === currentUser()?.id) return this.me();
    const known = this.members.get(uid);
    if (known === undefined && !this.asked.has(uid)) this.want(uid);
    return known;
  }

  /** 一条消息的发送者账号 uid; 系统发送者与 Agent 没有。 */
  uidOf(m: Message): string | undefined {
    return m.by ?? (m.source.id.startsWith(USER_SOURCE_PREFIX) ? m.source.id.slice(USER_SOURCE_PREFIX.length) : undefined);
  }

  sender(sid: string): SenderMeta | undefined {
    return this.senders.get(sid);
  }

  // 登记过的系统发送者与云 Agent (#128 #139), 已移出的 Agent 不列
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

  private want(uid: string): void {
    this.asked.add(uid);
    this.queue.add(uid);
    this.timer ??= setTimeout(() => void this.ask(), GATHER_MS);
  }

  private async ask(): Promise<void> {
    this.timer = undefined;
    const batch = [...this.queue].slice(0, USER_FACES_MAX);
    for (const u of batch) this.queue.delete(u);
    if (this.queue.size) this.timer = setTimeout(() => void this.ask(), GATHER_MS);
    const q = batch.map(encodeURIComponent).join(",");
    const r = await api<UserFaces>(`${PATH_USER_FACES}?${QUERY_IDS}=${q}`).catch(() => null);
    if (!r) {
      for (const u of batch) this.asked.delete(u);
      return;
    }
    for (const [u, a] of Object.entries(r.faces)) this.members.set(u, a);
    this.bump();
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
    this.asked.clear();
    this.queue.clear();
    this.bump();
  }
}

export const faces = new Faces();
