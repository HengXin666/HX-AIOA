import type { RoomMember, RosterDelta } from "@hx-aioa/protocol";

// 一个群的本地完整名单 (#1295): 按账号 id 存, 顺序按进群时间 (群主 joined 0 在最前)
export type Roster = ReadonlyMap<string, RoomMember>;

export const rosterFrom = (members: readonly RoomMember[]): Roster => new Map(members.map((m) => [m.id, m]));

/** 按 chat_sync 带的增量增删改, 返回新名单 (不改原来的)。 */
export function applyRoster(r: Roster, d: RosterDelta): Roster {
  const next = new Map(r);
  for (const id of d.del ?? []) next.delete(id);
  for (const m of d.put ?? []) next.set(m.id, m);
  return next;
}

export const rosterList = (r: Roster): RoomMember[] => [...r.values()].sort((a, b) => a.joined - b.joined || a.id.localeCompare(b.id));

/** 群资料里的人数和本地名单对不上: 漏了增量 (断线, 旧服务端, 别的路径改了成员), 要整份重取。 */
export const rosterDrifted = (r: Roster, members: number | undefined): boolean => members !== undefined && members !== r.size;
