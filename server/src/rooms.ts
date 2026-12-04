import { ROOM_INVITE_PREFIX, type ChatPatch, type RoomRole } from "@hx-aioa/protocol";
import { randomSecret, sha256 } from "./auth";
import { projectTables } from "./projects/schema";

type MemberRow = { grp: string; member: string; role: string; joined: number; prefs: string | null };
type InviteRow = { hash: string; grp: string; expires: number; uses: number; max: number; workspaces: string | null };
export type MemberPrefs = Pick<ChatPatch, "pinned" | "read">;
export type Membership = { grp: string; member: string; role: Exclude<RoomRole, "owner">; joined: number; prefs: MemberPrefs };
export type InviteCheck = { grp: string; workspaces: string[] } | "missing" | "expired";

// 群成员 = room_member ∪ 群所在项目的 project_member (#259, 不物化); 同一人取较高身份, 母号本来就看全部群, 不算进来
function merged(roomWhere: string, placeWhere: string): string {
  return `SELECT grp, member, CASE WHEN MAX(role = 'admin') = 1 THEN 'admin' ELSE 'member' END AS role, MIN(joined) AS joined, MAX(prefs) AS prefs FROM (
    SELECT grp, member, role, joined, prefs FROM room_member WHERE ${roomWhere}
    UNION ALL
    SELECT p.channel AS grp, m.member AS member, m.role AS role, m.joined AS joined, c.prefs AS prefs FROM chat_place p JOIN project_member m ON m.project = p.project
      LEFT JOIN chat_pref c ON c.grp = p.channel AND c.uid = m.member WHERE ${placeWhere} AND m.member <> ?
  ) GROUP BY grp, member`;
}
const BY_GRP = merged("grp = ?", "p.channel = ?");
const BY_USER = merged("member = ?", "m.member = ?");
const BY_PAIR = merged("grp = ? AND member = ?", "p.channel = ? AND m.member = ?");
const ALL = merged("1", "1");

// 多人群的成员与邀请, 与消息同在主库; 主键都以 grp 开头, 按群查走索引
export class RoomStore {
  constructor(
    private readonly sql: SqlStorage,
    private readonly owner: () => string = () => "",
  ) {
    projectTables(sql);
    sql.exec(
      "CREATE TABLE IF NOT EXISTS room_member (grp TEXT NOT NULL, member TEXT NOT NULL, role TEXT NOT NULL, joined INTEGER NOT NULL, prefs TEXT, PRIMARY KEY (grp, member)) WITHOUT ROWID",
    );
    sql.exec("CREATE INDEX IF NOT EXISTS room_member_by_user ON room_member (member)");
    sql.exec("CREATE TABLE IF NOT EXISTS room_invite (hash TEXT PRIMARY KEY, grp TEXT NOT NULL, expires INTEGER NOT NULL, uses INTEGER NOT NULL, max INTEGER NOT NULL)");
    if (!sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('room_invite')").toArray().some((c) => c.name === "workspaces")) sql.exec("ALTER TABLE room_invite ADD COLUMN workspaces TEXT");
  }

  members(grp: string): Membership[] {
    return this.sql.exec<MemberRow>(`SELECT * FROM (${BY_GRP}) ORDER BY joined, member`, grp, grp, this.owner()).toArray().map(toMembership);
  }

  /** 按 (joined, member) 翻页 (#130): after 为上一页最后一个。 */
  page(grp: string, after: { joined: number; member: string } | null, limit: number): Membership[] {
    const rows = after
      ? this.sql.exec<MemberRow>(`SELECT * FROM (${BY_GRP}) WHERE joined > ? OR (joined = ? AND member > ?) ORDER BY joined, member LIMIT ?`, grp, grp, this.owner(), after.joined, after.joined, after.member, limit)
      : this.sql.exec<MemberRow>(`SELECT * FROM (${BY_GRP}) ORDER BY joined, member LIMIT ?`, grp, grp, this.owner(), limit);
    return rows.toArray().map(toMembership);
  }

  /** 有成员的群 (主人改头像时这些群的成员列表要失效)。 */
  sharedGroups(): string[] {
    return this.sql.exec<{ grp: string }>(`SELECT DISTINCT grp FROM (${ALL})`, this.owner()).toArray().map((r) => r.grp);
  }

  member(grp: string, uid: string): Membership | null {
    const r = this.sql.exec<MemberRow>(BY_PAIR, grp, uid, grp, uid, this.owner()).toArray()[0];
    return r ? toMembership(r) : null;
  }

  // 有成员的群才是多人群, 只有自己的群不在表里
  shared(grp: string): boolean {
    return this.sql.exec(`SELECT 1 FROM (${BY_GRP}) LIMIT 1`, grp, grp, this.owner()).toArray().length > 0;
  }

  count(grp: string): number {
    return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM (${BY_GRP})`, grp, grp, this.owner()).one().n;
  }

  roomsOf(uid: string): Membership[] {
    return this.sql.exec<MemberRow>(BY_USER, uid, uid, this.owner()).toArray().map(toMembership);
  }

  add(grp: string, uid: string, role: Exclude<RoomRole, "owner">, now = Date.now()): void {
    this.sql.exec("INSERT INTO room_member (grp, member, role, joined) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", grp, uid, role, now);
  }

  setRole(grp: string, uid: string, role: Exclude<RoomRole, "owner">): boolean {
    return this.sql.exec("UPDATE room_member SET role = ? WHERE grp = ? AND member = ?", role, grp, uid).rowsWritten > 0;
  }

  remove(grp: string, uid: string): boolean {
    return this.sql.exec("DELETE FROM room_member WHERE grp = ? AND member = ?", grp, uid).rowsWritten > 0;
  }

  // 删号时退出所有群
  forget(uid: string): void {
    this.sql.exec("DELETE FROM room_member WHERE member = ?", uid);
    this.sql.exec("DELETE FROM chat_pref WHERE uid = ?", uid);
  }

  // 成员自己的置顶与已读; 已读只前进, 免打扰在 notify_pref。只经项目进来的人没有 room_member 行, 落 chat_pref
  patchPrefs(grp: string, uid: string, patch: MemberPrefs): MemberPrefs {
    const cur = this.member(grp, uid)?.prefs ?? {};
    const next: MemberPrefs = { ...cur };
    if (patch.pinned !== undefined) next.pinned = patch.pinned;
    if (patch.read !== undefined && patch.read > (cur.read ?? 0)) next.read = patch.read;
    const text = JSON.stringify(next);
    if (this.sql.exec("UPDATE room_member SET prefs = ? WHERE grp = ? AND member = ?", text, grp, uid).rowsWritten) this.sql.exec("DELETE FROM chat_pref WHERE grp = ? AND uid = ?", grp, uid);
    else this.sql.exec("INSERT INTO chat_pref (grp, uid, prefs) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET prefs = excluded.prefs", grp, uid, text);
    return next;
  }

  // workspaces: 群未归类时新注册账号加入的工作区 (#259)
  async createInvite(grp: string, ttlMs: number, max: number, workspaces: readonly string[] = [], now = Date.now()): Promise<{ code: string; expires: number }> {
    const code = randomSecret(ROOM_INVITE_PREFIX);
    const expires = now + ttlMs;
    this.sql.exec("DELETE FROM room_invite WHERE expires <= ?", now);
    this.sql.exec("INSERT INTO room_invite (hash, grp, expires, uses, max, workspaces) VALUES (?, ?, ?, 0, ?, ?)", await sha256(code), grp, expires, max, workspaces.length ? JSON.stringify(workspaces) : null);
    return { code, expires };
  }

  async checkInvite(code: string, now = Date.now()): Promise<InviteCheck> {
    const r = this.sql.exec<InviteRow>("SELECT * FROM room_invite WHERE hash = ?", await sha256(code)).toArray()[0];
    if (!r) return "missing";
    if (r.expires <= now || r.uses >= r.max) return "expired";
    return { grp: r.grp, workspaces: r.workspaces ? (JSON.parse(r.workspaces) as string[]) : [] };
  }

  // 用满的留到过期再清, 期间打开链接能提示 "已用完" 而不是 "无效"
  async useInvite(code: string): Promise<void> {
    this.sql.exec("UPDATE room_invite SET uses = uses + 1 WHERE hash = ?", await sha256(code));
  }

  dropRoom(grp: string): void {
    this.sql.exec("DELETE FROM room_member WHERE grp = ?", grp);
    this.sql.exec("DELETE FROM room_invite WHERE grp = ?", grp);
    this.sql.exec("DELETE FROM chat_pref WHERE grp = ?", grp);
    this.sql.exec("DELETE FROM notify_pref WHERE target = ?", grp);
    this.sql.exec("DELETE FROM chat_place WHERE channel = ?", grp);
  }
}

function toMembership(r: MemberRow): Membership {
  return { grp: r.grp, member: r.member, role: r.role === "admin" ? "admin" : "member", joined: r.joined, prefs: r.prefs ? (JSON.parse(r.prefs) as MemberPrefs) : {} };
}
