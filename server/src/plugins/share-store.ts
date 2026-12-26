import { MAX_SHARE_LOG, type Share, type ShareAccess, type ShareAction, type ShareLog, type ShareRole, SHARE_OWNER } from "@hx-aioa/protocol";
import { hasTable } from "../schema";

type Row = { plugin: string; type: string; rid: string; owner: string; member: string; role: string; state: string; inviter: string; at: number; expires: number | null };
export type ShareKey = { plugin: string; type: string; rid: string; owner: string; member: string };

const toShare = (r: Row): Share => ({ plugin: r.plugin, type: r.type, rid: r.rid, owner: r.owner, member: r.member, role: r.role as ShareRole, state: r.state as Share["state"], by: r.inviter, at: r.at, ...(r.expires ? { expires: r.expires } : {}) });
const same = (a: ShareKey, b: ShareKey) => a.plugin === b.plugin && a.type === b.type && a.rid === b.rid && a.owner === b.owner && a.member === b.member;
const KEY_WHERE = "plugin = ? AND type = ? AND rid = ? AND owner = ? AND member = ?";
const keyArgs = (k: ShareKey) => [k.plugin, k.type, k.rid, k.owner, k.member];

/**
 * 共享授权 (#204): 每条 (插件, 类型, 资源, 所有者, 成员) 一行, 外加审计。授权表小, 第一次用到时建表并整表读进内存,
 * ctx.access 只查内存; 没用过共享的部署唤醒时零开销。pending 过期的在读时当作不存在, cron 再真正删掉。
 */
const SHARE_DDL = [
  "CREATE TABLE IF NOT EXISTS share (plugin TEXT NOT NULL, type TEXT NOT NULL, rid TEXT NOT NULL, owner TEXT NOT NULL, member TEXT NOT NULL, role TEXT NOT NULL, state TEXT NOT NULL, inviter TEXT NOT NULL, at INTEGER NOT NULL, expires INTEGER, PRIMARY KEY (plugin, type, rid, owner, member))",
  "CREATE TABLE IF NOT EXISTS share_log (at INTEGER NOT NULL, action TEXT NOT NULL, owner TEXT NOT NULL, member TEXT NOT NULL, actor TEXT NOT NULL, body TEXT NOT NULL)",
];

export class ShareStore {
  private rows: Share[] | null = null;
  // 查过表不存在: 之后只读时不再每次查 (写入建表后自然清掉)
  private absent = false;

  constructor(private readonly sql: SqlStorage) {}

  /** 用过共享的部署 (表已在) 在 Hub 的 init 里把建表语句跑掉 (#1751); 没用过的仍等第一次写。 */
  schema(): void {
    if (this.rows || this.absent || !hasTable(this.sql, "share")) return;
    for (const q of SHARE_DDL) this.sql.exec(q);
  }

  // create: 写入时才建表; 只读时表还没有就当作空 (没用过共享的部署不建表)
  private all(create = false): Share[] {
    if (this.rows) return this.rows;
    if (!create && (this.absent || !hasTable(this.sql, "share"))) {
      this.absent = true;
      return [];
    }
    this.absent = false;
    for (const q of SHARE_DDL) this.sql.exec(q);
    this.rows = this.sql.exec<Row>("SELECT * FROM share").toArray().map(toShare);
    return this.rows;
  }

  private ready(): boolean {
    this.all();
    return this.rows !== null;
  }

  private live(now: number): Share[] {
    return this.all().filter((s) => s.state === "active" || (s.expires ?? 0) > now);
  }

  /** 全部有效授权 (含没过期的 pending)。 */
  list(now = Date.now()): Share[] {
    return this.live(now);
  }

  get(k: ShareKey, now = Date.now()): Share | undefined {
    return this.live(now).find((s) => same(s, k));
  }

  /** uid 对所有者 owner 的某个资源的访问权: 所有者本人是 owner, 已接受的授权按角色, 其余 null。只查内存。 */
  access(plugin: string, uid: string, type: string, rid: string, owner: string): ShareAccess | null {
    if (uid === owner) return SHARE_OWNER;
    return this.all().find((s) => s.state === "active" && s.plugin === plugin && s.type === type && s.rid === rid && s.owner === owner && s.member === uid)?.role ?? null;
  }

  put(s: Share): void {
    this.all(true);
    this.sql.exec(
      "INSERT INTO share (plugin, type, rid, owner, member, role, state, inviter, at, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (plugin, type, rid, owner, member) DO UPDATE SET role = excluded.role, state = excluded.state, inviter = excluded.inviter, at = excluded.at, expires = excluded.expires",
      ...keyArgs(s),
      s.role,
      s.state,
      s.by,
      s.at,
      s.expires ?? null,
    );
    this.rows = [...this.all().filter((x) => !same(x, s)), s];
  }

  remove(k: ShareKey): Share | undefined {
    const was = this.all().find((s) => same(s, k));
    if (!was) return undefined;
    this.sql.exec(`DELETE FROM share WHERE ${KEY_WHERE}`, ...keyArgs(k));
    this.rows = this.all().filter((s) => !same(s, k));
    return was;
  }

  /** 按条件删一批 (删号, 停用并清除, 资源没了, 过期), 最多 limit 条 (定时清理分批, #1470), 返回删掉的行。 */
  removeWhere(pick: (s: Share) => boolean, limit = Infinity): Share[] {
    const gone = this.all().filter(pick).slice(0, limit);
    for (const s of gone) this.sql.exec(`DELETE FROM share WHERE ${KEY_WHERE}`, ...keyArgs(s));
    if (gone.length) this.rows = this.all().filter((s) => !gone.some((g) => same(g, s)));
    return gone;
  }

  log(e: ShareLog): void {
    this.all(true);
    this.sql.exec("INSERT INTO share_log (at, action, owner, member, actor, body) VALUES (?, ?, ?, ?, ?, ?)", e.at, e.action, e.owner, e.member, e.by, JSON.stringify(e));
    // 超出上限才删最早的, 不是每次都多写
    const n = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM share_log").one().n;
    if (n > MAX_SHARE_LOG) this.sql.exec("DELETE FROM share_log WHERE rowid IN (SELECT rowid FROM share_log ORDER BY at LIMIT ?)", n - MAX_SHARE_LOG);
  }

  /** 某动作在 since 之后的次数: by 给了按发起人数, 否则按 (所有者, 成员) 数; 限流用。 */
  count(action: ShareAction, since: number, who: { by?: string; owner?: string; member?: string }): number {
    if (!this.ready()) return 0;
    if (who.by) return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM share_log WHERE action = ? AND at > ? AND actor = ?", action, since, who.by).one().n;
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM share_log WHERE action = ? AND at > ? AND owner = ? AND member = ?", action, since, who.owner ?? "", who.member ?? "").one().n;
  }

  recent(limit: number): ShareLog[] {
    if (!this.ready()) return [];
    return this.sql.exec<{ body: string }>("SELECT body FROM share_log ORDER BY at DESC, rowid DESC LIMIT ?", limit).toArray().map((r) => JSON.parse(r.body) as ShareLog);
  }
}
