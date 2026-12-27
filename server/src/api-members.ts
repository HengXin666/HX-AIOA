import { MEMBERS_DEFAULT_LIMIT, MEMBERS_MAX_LIMIT, QUERY_CURSOR, QUERY_LIMIT, QUERY_Q, dmPeers, type ChatPresence, type RoomMember, type RoomMembers, type RoomRole, type UserPublic, type UserRooms } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, ERR_FORBIDDEN } from "./constants";
import type { Core, ReqCtx } from "./core";
import { fnv } from "./agent-prompt";
import { clampInt, etagged, fail, json } from "./http";
import { ownerSeesRoom } from "./perm";
import { closedRoom, mustRole } from "./room-access";
import type { Membership } from "./rooms";

type After = { joined: number; member: string };

function brief(u: UserPublic, role: RoomRole, joined: number): RoomMember {
  return { id: u.id, name: u.name, display: u.display || u.name, role, joined, ...(u.avatar ? { avatar: u.avatar } : {}) };
}

// cursor 形如 "<joined>_<账号 id>", 是上一页最后一个成员
function parseCursor(raw: string): After | null {
  const i = raw.indexOf("_");
  const joined = Number(raw.slice(0, i));
  return i > 0 && Number.isSafeInteger(joined) ? { joined, member: raw.slice(i + 1) } : null;
}

const cursorOf = (m: Membership) => `${m.joined}_${m.member}`;
const hit = (u: UserPublic, q: string) => !q || u.name.toLowerCase().includes(q) || (u.display || "").toLowerCase().includes(q);
const later = (m: Membership, a: After | null) => !a || m.joined > a.joined || (m.joined === a.joined && m.member > a.member);

/** 一个人在群里的名单行 (chat_sync 的 roster 增量用, #1295); 群主是主人, 不在群里给 null。 */
export function memberBrief(core: Core, grp: string, uid: string): RoomMember | null {
  const u = core.users.get(uid);
  if (!u) return null;
  if (uid === core.users.ownerId()) return ownerSeesRoom(core, grp) ? brief(u, dmPeers(grp) ? "member" : "owner", 0) : null;
  const m = core.rooms.member(grp, uid);
  return m ? brief(u, m.role, m.joined) : null;
}

/** 一页成员: 群主 (主人) 只在第一页最前面; 单聊里主人不是一方时与别人的通知群里不列出。q 按用户名与昵称过滤。 */
export function membersPage(core: Core, grp: string, q: string, after: After | null, limit: number): RoomMembers {
  const ownerId = core.users.ownerId();
  const pair = dmPeers(grp);
  const owner = !after && ownerSeesRoom(core, grp) ? core.users.get(ownerId) : null;
  const out: RoomMember[] = owner && hit(owner, q) ? [brief(owner, pair ? "member" : "owner", 0)] : [];
  const want = Math.max(1, limit - out.length);
  // 不搜索时直接按键翻页; 搜索要看账号名字, 只能整群过一遍 (群一般不大)
  const rows = q ? core.rooms.members(grp).filter((m) => later(m, after)) : core.rooms.page(grp, after, want + 1);
  let taken = 0;
  let last: Membership | null = null;
  let more = false;
  for (const m of rows) {
    const u = core.users.get(m.member);
    if (!u || !hit(u, q)) {
      last = m;
      continue;
    }
    if (taken === want) {
      more = true;
      break;
    }
    out.push(brief(u, m.role, m.joined));
    taken += 1;
    last = m;
  }
  if (!q && rows.length > want) more = true;
  return { members: out, ...(more && last ? { next: cursorOf(last) } : {}) };
}

/** 群里的人: 成员, 加上群主 (主人); 单聊里主人不是一方时与别人的通知群里不算。 */
function peopleOf(core: Core, grp: string): string[] {
  const ownerId = core.users.ownerId();
  const ids = core.rooms.members(grp).map((m) => m.member);
  return ownerSeesRoom(core, grp) ? [ownerId, ...ids.filter((id) => id !== ownerId)] : ids;
}

/** GET /chats/{c}/presence (#130): 在线的人与最近在线时间, 现算不缓存; 群成员与主人能看。 */
export function chatPresence(c: ReqCtx): Response {
  const grp = decodeURIComponent(c.params[0] ?? "");
  mustRole(c.core, c.who, grp, "member");
  const ownerId = c.core.users.ownerId();
  const live = c.core.sockets.onlineUids(ownerId);
  const out: ChatPresence = { online: [], seen: {} };
  for (const id of peopleOf(c.core, grp)) {
    if (live.has(id)) out.online.push(id);
    const at = Math.max(c.core.sockets.leftAt(id, ownerId), c.core.users.seen?.(id) ?? 0);
    if (at > 0) out.seen[id] = at;
  }
  return json(out);
}

/** GET /chats/{c}/members?cursor=&limit=&q= (#130): ETag 是这一页内容的指纹 (#29806)。
 * 原来是 "成员数-群资料版本": 人数与版本没变但内容变了 (账号刚解析出来, 改昵称, 主人可见性, 换部署改了出参) 时一直回 304,
 * 浏览器拿着缓存里的旧页 (含一次空页) 不放, 成员列表就一直空。整页在内存里算, 不读库。 */
export function listMembers(c: ReqCtx): Response {
  const grp = decodeURIComponent(c.params[0] ?? "");
  mustRole(c.core, c.who, grp, "member");
  const sp = c.url.searchParams;
  const q = (sp.get(QUERY_Q) ?? "").trim().toLowerCase();
  const limit = Math.max(1, clampInt(sp.get(QUERY_LIMIT), MEMBERS_DEFAULT_LIMIT, MEMBERS_MAX_LIMIT));
  const after = parseCursor(sp.get(QUERY_CURSOR) ?? "");
  const page = membersPage(c.core, grp, q, after, limit);
  return etagged(c.req, `m-${fnv(JSON.stringify(page))}`, () => page);
}

const multi = (core: Core, uid: string) => core.rooms.roomsOf(uid).map((m) => m.grp).filter((g) => !closedRoom(g));

/** GET /users/{id}/rooms (#139): 调用者和 {id} 的共同群 (不含单聊), 资料卡用; 主人在所有群里。现算不缓存。 */
export function commonRooms(c: ReqCtx): Response {
  const owner = c.core.users.ownerId();
  const me = c.who.owner ? owner : c.who.member?.user.id;
  if (!me) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  const other = decodeURIComponent(c.params[0] ?? "");
  let channels: string[] = [];
  if (other && other !== me) {
    if (me === owner) channels = multi(c.core, other);
    else if (other === owner) channels = multi(c.core, me);
    else {
      const mine = new Set(multi(c.core, me));
      channels = multi(c.core, other).filter((g) => mine.has(g));
    }
  }
  return json({ channels: [...new Set(channels)].sort() } satisfies UserRooms);
}
