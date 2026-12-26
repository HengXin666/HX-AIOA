import { dmPeers, evCursor, selfOwnerOf, type ChatAgent, type ChatMeta, type Envelope, type RoomRole } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_DM, ERR_FORBIDDEN, ERR_NO_RESOURCE, ERR_SELF_ROOM } from "./constants";
import type { Core, Handler, Principal } from "./core";
import { ApiFail } from "./http";
import { ownerSeesRoom } from "./perm";
import { groupOf } from "./store";

// 我在群里的身份: 主人在它看得到的群都是群主, 看不到的群 (#487) 不算成员; 子号看成员表; key 不是成员
export function roleIn(core: Core, who: Principal, grp: string): RoomRole | null {
  if (who.owner) return ownerSeesRoom(core, grp) ? "owner" : null;
  if (!who.member) return null;
  return core.rooms.member(grp, who.member.user.id)?.role ?? null;
}

export function mustRole(core: Core, who: Principal, grp: string, min: RoomRole): RoomRole {
  const role = roleIn(core, who, grp);
  if (!role || rank(role) < rank(min)) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  return role;
}

export function rank(role: RoomRole): number {
  return role === "owner" ? 2 : role === "admin" ? 1 : 0;
}

// 人发的消息记下发送者账号; 用母号 token 时记母号
export function authorOf(core: Core, who: Principal): string | undefined {
  if (who.owner) return who.user?.id ?? core.users.ownerId();
  return who.member?.user.id;
}

// 单聊: 两人都是普通成员, peer 是对方, 没起名时用对方昵称当标题, 没设头像时用对方账号头像 (#147)
function dmView(core: Core, view: ChatMeta, uid: string): ChatMeta {
  const pair = dmPeers(view.channel);
  if (!pair) return view;
  const peer = pair[0] === uid ? pair[1] : pair[0];
  const u = core.users.get(peer);
  const title = !view.title && u ? { title: u.display || u.name } : {};
  const avatar = !view.avatar && u?.avatar ? { avatar: u.avatar } : {};
  return { ...view, kind: "dm", peer, role: "member", members: 2, ...title, ...avatar };
}

/** 主人能不能看到这个群: 别人之间的单聊与别的账号自己的通知群 (#200) 不给主人看; 是切点 perm.check 的 core (room.see), 别处经 perm.ts 调。 */
export function ownerSees(core: Core, channel: string): boolean {
  const pair = dmPeers(channel);
  if (pair) return pair.includes(core.users.ownerId());
  const self = selfOwnerOf(channel);
  return !self || self === core.users.ownerId();
}

/** 写入前: 母号对看不到的群按不存在处理 (#487); 子号与 key 不在这里判断。 */
export function mustSee(core: Core, who: Principal, channel: string): void {
  if (who.owner && !ownerSeesRoom(core, channel)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RESOURCE);
}

/** 路径第一段是群的路由: 先过 mustSee。 */
export const seenRoom =
  (h: Handler): Handler =>
  (c) => {
    mustSee(c.core, c.who, decodeURIComponent(c.params[0] ?? ""));
    return h(c);
  };

/** 合并转发卡片能展开出哪些原消息: 母号做的卡片只含它看得到的群 (#485 之前做的旧卡片不再带出别人的单聊与子号通知群); 子号做的照旧。 */
export function cardRefOk(core: Core, card: Envelope): (ev: Envelope) => boolean {
  const byOwner = !card.by || card.by === core.users.ownerId();
  return byOwner ? (ev) => ownerSeesEv(core, ev) : () => true;
}

/** 母号看不看得到这条事件: 按它归的群 (没写 channel 的按来源归群, 指标不归群)。 */
export const ownerSeesEv = (core: Core, ev: Envelope): boolean => ownerSeesRoom(core, groupOf(ev) ?? "");

/** 母号看不到这个群 (长连推送按它跳过母号的连接)。 */
export const ownerHides = (core: Core, grp: string): boolean => !ownerSeesRoom(core, grp);

/** 母号的总览与各种全量读事件只含它看得到的群, 不含别的账号自己的通知群与别人之间的单聊 (#481)。 */
export const ownerFeed = (core: Core, evs: Envelope[]): Envelope[] => evs.filter((e) => ownerSeesEv(core, e));

/** 母号翻页读事件: read(cursor) 每次读 limit 条, 跳过看不到的群后仍凑满 limit, 客户端 "不满一页就停" 的翻页不会提前停。 */
export async function ownerPage(core: Core, limit: number, cursor: number, read: (cursor: number) => Promise<Envelope[]>): Promise<Envelope[]> {
  const out: Envelope[] = [];
  for (;;) {
    const page = await read(cursor);
    for (const ev of page) {
      if (!ownerSeesEv(core, ev)) continue;
      out.push(ev);
      if (out.length >= limit) return out;
    }
    const last = page.at(-1);
    if (!last || page.length < limit) return out;
    cursor = evCursor(last);
  }
}

/** 不能加人, 邀请, 设管理员, 接入 Agent 的群 (单聊, 账号自己的通知群): 返回错误前缀, 其余为 null。 */
export function closedRoom(channel: string): string | null {
  if (dmPeers(channel)) return ERR_DM;
  return selfOwnerOf(channel) ? ERR_SELF_ROOM : null;
}

// 我对本群的提醒
function notifyView(core: Core, uid: string, channel: string): Pick<ChatMeta, "notify"> {
  const notify = core.projects.notifyMode(uid, channel);
  return notify ? { notify } : {};
}

const withRead = (view: ChatMeta, read: number): ChatMeta => (read > (view.read ?? 0) ? { ...view, read } : view);

// 子号看到的群资料: 共享的标题头像 + 自己的置顶, 提醒与已读; Agent 等主人私有字段不给
export function memberView(core: Core, grp: string, uid: string): ChatMeta | null {
  const m = core.rooms.member(grp, uid);
  if (!m) return null;
  const meta = core.chats.chat(grp) ?? { channel: grp, updated: m.joined };
  const { agents: _a, pinned: _p, read: _r, digest: _d, ...shared } = meta;
  const view = { ...shared, ...m.prefs, ...notifyView(core, uid, grp), role: m.role, members: core.rooms.count(grp) + 1, updated: Math.max(meta.updated, m.joined) };
  return dmView(core, withRead(view, core.chats.reads.get(uid, grp)), uid);
}

// 主人看到的群资料: 多人群补上身份与人数, 已读取 chat_read, Agent 活跃合进内存里较新的
export function ownerView(core: Core, meta: ChatMeta, reads?: Map<string, number>): ChatMeta {
  const owner = core.users.ownerId();
  let view = withRead({ ...meta, ...notifyView(core, owner, meta.channel) }, reads ? (reads.get(meta.channel) ?? 0) : core.chats.reads.get(owner, meta.channel));
  const live = (a: ChatAgent) => core.chats.active.get(a.keyId) ?? 0;
  const agents = view.agents ?? [];
  if (agents.some((a) => live(a) > (a.active ?? 0))) view = { ...view, agents: agents.map((a) => (live(a) > (a.active ?? 0) ? { ...a, active: live(a) } : a)) };
  const n = core.rooms.count(meta.channel);
  if (n) view = { ...view, role: "owner", members: n + 1 };
  return dmView(core, view, owner);
}
