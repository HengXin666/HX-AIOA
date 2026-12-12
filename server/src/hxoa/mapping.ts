import { domainTarget, mappingScopeKey, parseMapping, resolveMapping, type AgentLink, type AgentSession, type Mapping, type MappingHit, type MappingPlace, type MappingScope } from "@hx-aioa/protocol";

type Body = { body: string };
type LinkRow = { grant: string; conn: string; tok: string };
// 经映射接入的 hxoa 登录: 连接令牌密钥用外接令牌明文加密 (库里没有外接令牌明文, 库泄露也解不开), 只在打开网页指引时现解
export type HxoaLogin = { base: string; sealed: string };

/**
 * 工作区映射的存储 (#612 P4, 设计 docs/design/workspace-mapping.md 第 2 到 5 节), 和 hxoa 接入同一个库:
 * 一个范围一条映射, 记录归建映射的账号 (u); AgentLink 与 hxoa 登录由 P7 颁发时写; hxoad 离线时没删成的连接令牌记在 unrevoked 等补删;
 * 云 Agent 会话 (P12) 每轮一行, 主键 (外接令牌, gen), 重置只插新行, 旧行不改不删, 记录归颁发人。
 */
export class MappingStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS hxoa_mapping (skey TEXT PRIMARY KEY, u TEXT NOT NULL, body TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS hxoa_link (grant TEXT PRIMARY KEY, conn TEXT NOT NULL, tok TEXT NOT NULL, u TEXT NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS hxoa_link_tok ON hxoa_link (conn, tok)");
    sql.exec("CREATE TABLE IF NOT EXISTS hxoa_login (grant TEXT PRIMARY KEY, base TEXT NOT NULL, sealed TEXT NOT NULL, u TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS hxoa_unrevoked (conn TEXT NOT NULL, tok TEXT NOT NULL, u TEXT NOT NULL, PRIMARY KEY (conn, tok)) WITHOUT ROWID");
    sql.exec("CREATE TABLE IF NOT EXISTS hxoa_session (grant TEXT NOT NULL, gen INTEGER NOT NULL, body TEXT NOT NULL, u TEXT NOT NULL, PRIMARY KEY (grant, gen)) WITHOUT ROWID");
  }

  /** 这一层自己的映射; 库里的坏行当没有。 */
  get(scope: MappingScope): Mapping | null {
    return this.byKeys([mappingScopeKey(scope)])[0] ?? null;
  }

  /** 群所在三层各自的映射 (最多三条), 不判继承。 */
  candidates(place: MappingPlace): Mapping[] {
    const keys = [mappingScopeKey({ kind: "room", channel: place.channel })];
    if (place.domain) keys.push(domainTarget(place.domain));
    if (place.project) keys.push(place.project);
    return this.byKeys(keys);
  }

  /** 切点 workspace.mapping.resolve 的 core: 实现: 候选交给协议的 resolveMapping (群 > 域 > 项目)。 */
  resolve(place: MappingPlace): MappingHit | null {
    return resolveMapping(this.candidates(place), place);
  }

  put(m: Mapping): void {
    this.sql.exec("INSERT INTO hxoa_mapping (skey, u, body) VALUES (?, ?, ?) ON CONFLICT (skey) DO UPDATE SET u = excluded.u, body = excluded.body", mappingScopeKey(m.scope), m.owner, JSON.stringify(m));
  }

  clear(scope: MappingScope): boolean {
    return this.sql.exec("DELETE FROM hxoa_mapping WHERE skey = ?", mappingScopeKey(scope)).rowsWritten > 0;
  }

  /** 还有映射用这条接入吗 (最后一条删掉时关推送)。 */
  usesConn(conn: string): boolean {
    return this.sql.exec("SELECT 1 FROM hxoa_mapping WHERE json_extract(body, '$.conn') = ? LIMIT 1", conn).toArray().length > 0;
  }

  link(l: AgentLink, owner: string): void {
    this.sql.exec("INSERT INTO hxoa_link (grant, conn, tok, u) VALUES (?, ?, ?, ?) ON CONFLICT (grant) DO UPDATE SET conn = excluded.conn, tok = excluded.tok, u = excluded.u", l.grant, l.conn, l.tok, owner);
  }

  /** 这条 hxoa 接入上某个连接令牌对应的授权; 不是经映射接入的返回 null。 */
  linkOf(conn: string, tok: string): AgentLink | null {
    return this.sql.exec<LinkRow>("SELECT grant, conn, tok FROM hxoa_link WHERE conn = ? AND tok = ?", conn, tok).toArray()[0] ?? null;
  }

  links(conn: string): AgentLink[] {
    return this.sql.exec<LinkRow>("SELECT grant, conn, tok FROM hxoa_link WHERE conn = ?", conn).toArray();
  }

  /** 这条授权关联的连接令牌与它所在接入的主人 (删令牌要用他的管理令牌)。 */
  linkByGrant(grant: string): (AgentLink & { owner: string }) | null {
    return this.sql.exec<LinkRow & { owner: string }>("SELECT grant, conn, tok, u AS owner FROM hxoa_link WHERE grant = ?", grant).toArray()[0] ?? null;
  }

  unlink(grant: string): void {
    this.sql.exec("DELETE FROM hxoa_link WHERE grant = ?", grant);
    this.sql.exec("DELETE FROM hxoa_login WHERE grant = ?", grant);
  }

  saveLogin(grant: string, login: HxoaLogin, owner: string): void {
    this.sql.exec("INSERT INTO hxoa_login (grant, base, sealed, u) VALUES (?, ?, ?, ?) ON CONFLICT (grant) DO UPDATE SET base = excluded.base, sealed = excluded.sealed, u = excluded.u", grant, login.base, login.sealed, owner);
  }

  loginOf(grant: string): HxoaLogin | null {
    return this.sql.exec<HxoaLogin>("SELECT base, sealed FROM hxoa_login WHERE grant = ?", grant).toArray()[0] ?? null;
  }

  markUnrevoked(conn: string, tok: string, owner: string): void {
    this.sql.exec("INSERT INTO hxoa_unrevoked (conn, tok, u) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", conn, tok, owner);
  }

  unrevoked(conn: string): string[] {
    return this.sql.exec<{ tok: string }>("SELECT tok FROM hxoa_unrevoked WHERE conn = ?", conn).toArray().map((r) => r.tok);
  }

  revokedNow(conn: string, tok: string): void {
    this.sql.exec("DELETE FROM hxoa_unrevoked WHERE conn = ? AND tok = ?", conn, tok);
  }

  /** 这把令牌最新一轮会话 (派活只认它); 没派过活返回 null。 */
  session(grant: string): AgentSession | null {
    return this.sessions(grant, 1)[0] ?? null;
  }

  /** 正绑着网关上这个对话的授权 (#641): 每个授权只看最新一轮。 */
  grantsAt(gateway: string, accountId: string, projectId: string): string[] {
    return this.sql
      .exec<{ grant: string }>("SELECT grant FROM hxoa_session s WHERE gen = (SELECT MAX(gen) FROM hxoa_session WHERE grant = s.grant) AND json_extract(body, '$.gateway') = ? AND json_extract(body, '$.accountId') = ? AND json_extract(body, '$.projectId') = ? AND json_extract(body, '$.endedAt') IS NULL", gateway, accountId, projectId)
      .toArray()
      .map((r) => r.grant);
  }

  /** 全部轮次, 新的在前。 */
  sessions(grant: string, limit = -1): AgentSession[] {
    return this.sql.exec<Body>("SELECT body FROM hxoa_session WHERE grant = ? ORDER BY gen DESC LIMIT ?", grant, limit).toArray().map((r) => JSON.parse(r.body) as AgentSession);
  }

  /** 写一轮 (新开或更新同一轮), 别的轮次不动。 */
  putSession(s: AgentSession, issuer: string): void {
    this.sql.exec("INSERT INTO hxoa_session (grant, gen, body, u) VALUES (?, ?, ?, ?) ON CONFLICT (grant, gen) DO UPDATE SET body = excluded.body", s.grant, s.gen, JSON.stringify(s), issuer);
  }

  /** 外接令牌吊销了: 最新一轮标结束, 记录都留着。 */
  endSession(grant: string, now: number): void {
    const s = this.session(grant);
    if (s && !s.endedAt) this.sql.exec("UPDATE hxoa_session SET body = ? WHERE grant = ? AND gen = ?", JSON.stringify({ ...s, endedAt: now }), grant, s.gen);
  }

  /** 这个账号的管理令牌发出去还没收回的连接令牌: 经映射颁发的与离线时没删成的。 */
  owned(uid: string): { conn: string; tok: string }[] {
    return this.sql.exec<{ conn: string; tok: string }>("SELECT conn, tok FROM hxoa_link WHERE u = ? UNION SELECT conn, tok FROM hxoa_unrevoked WHERE u = ?", uid, uid).toArray();
  }

  /** 账号删了: 他建的映射, 关联与待删一并清掉 (管理令牌是他的, 别人接不过去)。 */
  purge(uid: string): number {
    let n = 0;
    for (const t of ["hxoa_mapping", "hxoa_link", "hxoa_login", "hxoa_unrevoked", "hxoa_session"]) n += this.sql.exec(`DELETE FROM ${t} WHERE u = ?`, uid).rowsWritten;
    return n;
  }

  private byKeys(keys: string[]): Mapping[] {
    const rows = this.sql.exec<Body>(`SELECT body FROM hxoa_mapping WHERE skey IN (${keys.map(() => "?").join(", ")})`, ...keys).toArray();
    return rows.flatMap((r) => {
      const m = parseMapping(JSON.parse(r.body));
      return typeof m === "string" ? [] : [m];
    });
  }
}
