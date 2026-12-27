import { ROOM_INVITE_PREFIX, type ChatPatch, type RoomRole } from "@hx-aioa/protocol";
import { randomSecret, sha256 } from "./auth";
import { MEMBER_SNAP, placeChanged, placeGen, projectTables } from "./projects/schema";
import { snapDrop, snapGet, snapPut } from "./schema";
import { ensureColumns } from "./schema";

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
const ALL = `SELECT * FROM (${merged("1", "1")}) ORDER BY joined, member`;
// 按群 / 按人合并 (#1563): 走 room_member 主键与 room_member_by_user, chat_place 主键与 chat_place_by_project, project_member 两个索引; 绑 (键, 键, 主人)
const BY_GRP = `SELECT * FROM (${merged("grp = ?", "p.channel = ?")}) ORDER BY joined, member`;
const BY_UID = `SELECT * FROM (${merged("member = ?", "m.member = ?")}) ORDER BY joined, member`;
type MemberSnap = { owner: string; rows: Membership[] };
const isMemberSnap = (v: unknown): v is MemberSnap => typeof v === "object" && v !== null && typeof (v as MemberSnap).owner === "string" && Array.isArray((v as MemberSnap).rows);
const copy = (m: Membership): Membership => ({ ...m, prefs: { ...m.prefs } });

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
    ensureColumns(sql, "room_invite", [["workspaces", "TEXT"]]);
  }

  // 合并后的成员表放内存 (#1281): 原来一个请求按群, 按人, 按 (群, 人) 跑十几遍合并查询; 表只有几十行, 结构写入 (placeGen) 后才重读
  private cache: { gen: number; owner: string; rows: Membership[] } | null = null;

  // 冷实例 (#1563): 原来头一次问任何一个群或人就整表合并 (线上每次约 89 行, 换实例就重读); 只问某群或某人时按键合并读那几行, 同一结构版本内按键记住;
  // 整表只在真要全部 (sharedGroups) 时读, 读过就都从整表答。已读等 prefs 写入原地改内存里的同一行 (patchPrefs)
  private keyed: { gen: number; owner: string; grp: Map<string, Membership[]>; uid: Map<string, Membership[]> } | null = null;

  private all(): Membership[] {
    const gen = placeGen(this.sql);
    const owner = this.owner();
    if (this.cache?.gen === gen && this.cache.owner === owner) return this.cache.rows;
    // 冷实例 (#2010): 先读整份快照 1 行; 没有 (从没算过, 或结构写过已作废) 才整表合并, 读完写回
    let rows = this.fromSnap(gen, owner);
    if (!rows) snapPut(this.sql, MEMBER_SNAP, { owner, rows: (rows = this.sql.exec<MemberRow>(ALL, owner).toArray().map(toMembership)) } satisfies MemberSnap);
    this.cache = { gen, owner, rows };
    return rows;
  }

  // 整份快照 (#2010): 同一结构版本只读一次, 没有就记下, 按键单查照旧 (#1563)
  private snapMiss = -1;
  private fromSnap(gen: number, owner: string): Membership[] | null {
    if (this.snapMiss === gen) return null;
    const s = snapGet(this.sql, MEMBER_SNAP, isMemberSnap);
    if (s?.owner === owner) return s.rows;
    this.snapMiss = gen;
    return null;
  }

  private by(kind: "grp" | "uid", key: string): Membership[] {
    const gen = placeGen(this.sql);
    const owner = this.owner();
    if (this.cache?.gen === gen && this.cache.owner === owner) return this.cache.rows.filter((m) => (kind === "grp" ? m.grp : m.member) === key);
    const snap = this.fromSnap(gen, owner); // 有整份快照就整份装上 (1 行), 之后都从内存答
    if (snap) return (this.cache = { gen, owner, rows: snap }).rows.filter((m) => (kind === "grp" ? m.grp : m.member) === key);
    if (this.keyed?.gen !== gen || this.keyed.owner !== owner) this.keyed = { gen, owner, grp: new Map(), uid: new Map() };
    const map = this.keyed[kind];
    let rows = map.get(key);
    if (!rows) map.set(key, (rows = this.sql.exec<MemberRow>(kind === "grp" ? BY_GRP : BY_UID, key, key, owner).toArray().map(toMembership)));
    return rows;
  }

  members(grp: string): Membership[] {
    return this.by("grp", grp).map(copy);
  }

  /** 按 (joined, member) 翻页 (#130): after 为上一页最后一个。 */
  page(grp: string, after: { joined: number; member: string } | null, limit: number): Membership[] {
    const rows = this.members(grp);
    return (after ? rows.filter((m) => m.joined > after.joined || (m.joined === after.joined && m.member > after.member)) : rows).slice(0, limit);
  }

  /** 有成员的群 (主人改头像时这些群的成员列表要失效)。 */
  sharedGroups(): string[] {
    return [...new Set(this.all().map((m) => m.grp))];
  }

  member(grp: string, uid: string): Membership | null {
    const m = this.by("grp", grp).find((x) => x.member === uid);
    return m ? copy(m) : null;
  }

  // 有成员的群才是多人群, 只有自己的群不在表里
  shared(grp: string): boolean {
    return this.by("grp", grp).length > 0;
  }

  count(grp: string): number {
    return this.by("grp", grp).length;
  }

  roomsOf(uid: string): Membership[] {
    return this.by("uid", uid).map(copy);
  }

  add(grp: string, uid: string, role: Exclude<RoomRole, "owner">, now = Date.now()): void {
    if (this.sql.exec("INSERT INTO room_member (grp, member, role, joined) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", grp, uid, role, now).rowsWritten) placeChanged(this.sql);
  }

  setRole(grp: string, uid: string, role: Exclude<RoomRole, "owner">): boolean {
    return this.changed(this.sql.exec("UPDATE room_member SET role = ? WHERE grp = ? AND member = ?", role, grp, uid).rowsWritten);
  }

  remove(grp: string, uid: string): boolean {
    return this.changed(this.sql.exec("DELETE FROM room_member WHERE grp = ? AND member = ?", grp, uid).rowsWritten);
  }

  private changed(n: number): boolean {
    if (n) placeChanged(this.sql);
    return n > 0;
  }

  // 删号时退出所有群
  forget(uid: string): void {
    this.sql.exec("DELETE FROM room_member WHERE member = ?", uid);
    this.sql.exec("DELETE FROM chat_pref WHERE uid = ?", uid);
    placeChanged(this.sql);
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
    // 已读每次 ack 都走这里: 只改内存里这一行, 不作废整表 (合并结果的 prefs 就是刚写的这份)
    const gen = placeGen(this.sql);
    const live = [...(this.cache?.gen === gen ? this.cache.rows : []), ...(this.keyed?.gen === gen ? [...(this.keyed.grp.get(grp) ?? []), ...(this.keyed.uid.get(uid) ?? [])] : [])];
    for (const hit of live) if (hit.grp === grp && hit.member === uid) hit.prefs = { ...next };
    // 整份快照 (#2010): 整份在内存就就地写回, 不在就作废
    if (this.cache?.gen === gen && this.cache.owner === this.owner()) snapPut(this.sql, MEMBER_SNAP, { owner: this.cache.owner, rows: this.cache.rows } satisfies MemberSnap);
    else snapDrop(this.sql, MEMBER_SNAP);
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
    placeChanged(this.sql);
  }
}

function toMembership(r: MemberRow): Membership {
  return { grp: r.grp, member: r.member, role: r.role === "admin" ? "admin" : "member", joined: r.joined, prefs: r.prefs ? (JSON.parse(r.prefs) as MemberPrefs) : {} };
}
