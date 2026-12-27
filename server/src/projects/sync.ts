import { syncChat, syncSelf } from "../chat-sync";
import type { Core } from "../core";

/** 某人加入或退出项目: 项目增量走 feed, 这些群的 chat_sync 只发给他本人 (退出时不带资料, 客户端据此去掉)。 */
export function memberMoved(core: Core, project: string, uid: string): void {
  if (uid === core.users.ownerId()) return;
  for (const p of core.projects.places([project])) syncSelf(core, p.channel, uid);
}

export const membersOf = (core: Core, chats: readonly string[]) => new Map(chats.map((ch) => [ch, core.rooms.members(ch).map((m) => m.member)]));

/** 群换了位置或项目没了: 群资料推给现在的成员, 失去它的人收不带资料的帧。 */
export function chatsMoved(core: Core, before: Map<string, string[]>): void {
  for (const [ch, was] of before) {
    const now = new Set(core.rooms.members(ch).map((m) => m.member));
    syncChat(core, ch, { also: was.filter((u) => !now.has(u)) });
  }
}

/** 发言即加入 (C1) 之后同样推项目增量与群资料。 */
export function joinOnSend(core: Core, channel: string, uid: string): void {
  // 已在项目里 (几乎每条发言) 什么都不变 (#1977): 不记项目增量, 不排 400 毫秒的项目帧定时器把主 Hub 撑醒, 不给自己重发一帧一样的项目
  const project = core.projects.joinsOnSend(channel, uid);
  if (!project || !core.projects.canSeeChat(uid, channel)) return;
  if (core.projectFeed.change({ projects: [project], users: [uid] }, () => core.projects.joinOnSend(channel, uid))) memberMoved(core, project, uid);
}
