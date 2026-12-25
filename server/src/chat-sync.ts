import type { AgentActiveFrame, ChatMeta, ChatReadFrame, ChatSyncFrame, RosterDelta } from "@hx-aioa/protocol";
import type { Core } from "./core";
import { ownerSeesRoom } from "./perm";
import { memberView, ownerView } from "./room-access";

const TOPIC = "chats";

/**
 * 群资料变了: 带上收帧人视图下的整份资料, 只发给群成员与主人 (#129)。
 * also: 刚被移出 / 群被删的人, 发不带资料的帧让他们重拉; ownerOnly: 只改了主人私有的字段 (Agent); roster: 成员增量, 端上据此改本地名单 (#1295); bots: 在读名单变了, 端上重读 GET ctx。
 */
export function syncChat(core: Core, channel: string, opt: { also?: string[]; ownerOnly?: boolean; roster?: RosterDelta; bots?: boolean } = {}): void {
  const meta = core.chats.chat(channel);
  // 信息流标签在 VPS (#1441): 本实例还没取过就先取再发, 免得端上标签闪回默认
  if (core.chats.feed?.missing(meta)) return void core.chats.feed.load(core).then(() => syncChat(core, channel, opt), () => undefined);
  const bare = { t: "chat_sync", topic: TOPIC, channel, ...(opt.roster ? { roster: opt.roster } : {}), ...(opt.bots ? { bots: true as const } : {}) } satisfies ChatSyncFrame;
  const members = opt.ownerOnly ? [] : core.rooms.members(channel).map((m) => m.member);
  const gone = new Set(opt.also ?? []);
  core.sockets.toEach([...members, ...gone], (uid) => {
    if (uid === null) {
      if (!ownerSeesRoom(core, channel)) return null;
      return meta && !meta.deleted ? { ...bare, chat: ownerView(core, meta) } : bare;
    }
    const chat: ChatMeta | null = gone.has(uid) ? null : memberView(core, channel, uid);
    return chat ? { ...bare, chat } : bare;
  });
}

/** 收藏变了: 只通知这几个账号自己的设备 (收藏按账号存)。 */
export function syncFavorites(core: Core, accounts: Iterable<string>): void {
  const frame = { t: "chat_sync", topic: "favorites" } satisfies ChatSyncFrame;
  for (const uid of new Set(accounts)) core.sockets.toUser(uid, core.users.ownerId(), frame);
}

/** 子号只改了自己的置顶 / 免打扰: 只推给他自己的设备。 */
export function syncSelf(core: Core, channel: string, uid: string): void {
  if (core.chats.feed?.missing(core.chats.chat(channel))) return void core.chats.feed.load(core).then(() => syncSelf(core, channel, uid), () => undefined);
  const chat = memberView(core, channel, uid);
  core.sockets.toUser(uid, core.users.ownerId(), { t: "chat_sync", topic: TOPIC, channel, ...(chat ? { chat } : {}) } satisfies ChatSyncFrame);
}

/** 只改了某人自己的设置 (提醒): 母号收主人视图, 子号只推给他自己。 */
export function syncMine(core: Core, channel: string, uid: string): void {
  if (uid === core.users.ownerId()) syncChat(core, channel, { ownerOnly: true });
  else syncSelf(core, channel, uid);
}

/** 已读只推给本人的设备, 不改群资料也不让别人重拉。 */
export function pushRead(core: Core, uid: string, channel: string, read: number): void {
  core.sockets.toUser(uid, core.users.ownerId(), { t: "chat_read", channel, read } satisfies ChatReadFrame);
}

/** Agent 活跃变了: 推给主人的设备 (Agent 资料只有主人看得到)。 */
export function pushActive(core: Core, channel: string, keyId: string, active: number): void {
  core.sockets.toV1Clients({ t: "agent_active", channel, keyId, active } satisfies AgentActiveFrame);
}
