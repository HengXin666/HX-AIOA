import { domainTarget, mappingScopeKey, parseMapping, resolveMapping, type AgentLink, type AgentSession, type Mapping, type MappingHit, type MappingPlace, type MappingScope } from "@hx-aioa/protocol";
import { hasTable } from "../schema";
import { stable } from "../schema-ver";
import { adoptLegacy, HT } from "./tables";

type Body = { body: string };
// 经映射接入的 hxoa 登录: 连接令牌密钥用外接令牌明文加密 (库里没有外接令牌明文, 库泄露也解不开), 只在打开网页指引时现解; 一条授权每个绑定一行, ws 空是 #700 前迁来的 (映射的第一个绑定)
export type HxoaLogin = { base: string; sealed: string };
export type LinkRow = AgentLink & HxoaLogin & { ws: string; owner: string };
/** 记关联时给的一把 (#2217 成批记): 登录信息可缺 */
export type LinkInput = AgentLink & Partial<HxoaLogin>;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0); // 同 SQLite 默认 BINARY 排序
const LINK_COLS = "grant, conn, tok, ws, base, sealed, u AS owner";

/**
 * 工作区映射的存储 (#612 P4, 设计 docs/design/workspace-mapping.md 第 2 到 5 节), 和 hxoa 接入同一个库:
 * 一个范围一条映射 (可绑多个工作区, #700), 记录归建映射的账号 (u); AgentLink 与 hxoa 登录由 P7 颁发时写, 每个绑定一行; hxoad 离线时没删成的连接令牌记在 unrevoked 等补删;
 * 云 Agent 会话 (P12) 每轮一行, 主键 (外接令牌, gen), 重置只插新行, 旧行不改不删, 记录归颁发人。
 */
export class MappingStore {
  // 每把外接令牌的 hxoa 关联 (#1489): 群里的 Agent 列表每把令牌都问, 返回副本
  // #1711: 整份关联存 link_all 一行, 冷唤醒读 1 行按令牌分组留内存
  // #1873: link / unlink / dropLink / purge 只按主键重读改到的那几把授权, 就地改内存与 link_all (原来删了那行, 下一次吊销 / release 整读关联表重算); 只有那行从没算过或坏了才整读一次
  private byGrant: Map<string, LinkRow[]> | null = null;
  // 每条接入上连接令牌到授权的关联 (#1518): hxoa 每次推心跳逐令牌都问, 按接入一次读齐 (每令牌取 grant 最小的一条, 与单查同序)
  // #1873: 有写只按 (conn, tok) 索引重算改到的令牌, 就地改 conn_tok 那一行 (原来删了整份, 下次心跳整读这条接入的全部关联)
  private readonly byConn = new Map<string, Map<string, AgentLink>>();

  constructor(private readonly sql: SqlStorage) {
    adoptLegacy(sql, "mapping");
    adoptLegacy(sql, "links");
    adoptLegacy(sql, "unrevoked");
    adoptLegacy(sql, "session");
    adoptLegacy(sql, "flag");
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.mapping} (skey TEXT PRIMARY KEY, u TEXT NOT NULL, body TEXT NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.links} (grant TEXT NOT NULL, conn TEXT NOT NULL, tok TEXT NOT NULL, ws TEXT NOT NULL, base TEXT NOT NULL, sealed TEXT NOT NULL, u TEXT NOT NULL, PRIMARY KEY (grant, conn, tok)) WITHOUT ROWID`);
    sql.exec(`CREATE INDEX IF NOT EXISTS ${HT.linksTok} ON ${HT.links} (conn, tok)`);
    // 删账号时 owned / purge 按 u 查删 (#1321): 不再每次整表扫; 关联一天只新写十几条
    sql.exec(`CREATE INDEX IF NOT EXISTS ${HT.linksU} ON ${HT.links} (u)`);
    // 每条接入 "令牌 → grant 最小的一条" 的整份结果 (#1555): 冷唤醒读 1 行, 不再整读这条接入的全部关联; 关联一变就删, 下次读时重算写回
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.connTok} (conn TEXT PRIMARY KEY, map TEXT NOT NULL) WITHOUT ROWID`);
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.linkAll} (k INTEGER PRIMARY KEY, body TEXT NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.unrevoked} (conn TEXT NOT NULL, tok TEXT NOT NULL, u TEXT NOT NULL, PRIMARY KEY (conn, tok)) WITHOUT ROWID`);
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.session} (grant TEXT NOT NULL, gen INTEGER NOT NULL, body TEXT NOT NULL, u TEXT NOT NULL, PRIMARY KEY (grant, gen)) WITHOUT ROWID`);
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.flag} (k TEXT PRIMARY KEY) WITHOUT ROWID`);
    this.migrate();
  }

  /** 全部映射 (一次性补算用)。 */
  all(): Mapping[] {
    return this.parse(this.sql.exec<Body>(`SELECT body FROM ${HT.mapping}`).toArray());
  }

  flagged(k: string): boolean {
    return stable(this.sql, `${HT.flag}`, `SELECT 1 FROM ${HT.flag} WHERE k = ?`, k).length > 0;
  }

  /** 删掉 prefix 开头, 除 keep 以外的标记 (按主键范围, 不扫别的)。 */
  unflag(prefix: string, keep: string): void {
    this.sql.exec(`DELETE FROM ${HT.flag} WHERE k >= ? AND k < ? AND k != ?`, prefix, prefix + "\uffff", keep);
  }

  unflagOne(k: string): void {
    this.sql.exec(`DELETE FROM ${HT.flag} WHERE k = ?`, k);
  }

  flag(k: string): void {
    this.sql.exec(`INSERT INTO ${HT.flag} (k) VALUES (?) ON CONFLICT DO NOTHING`, k);
  }

  /**
   * 一个范围一个工作区时的旧数据 (#700 前): 映射补上单元素 binds; 一条授权一行的 hxoa_link + hxoa_login 并进 hxoa_links (ws 空 = 映射的第一个绑定)。
   * 每次唤醒都会构造, 所以先看旧表在不在 (hasTable, 不扫映射表, #764); 迁完旧表就删了。
   */
  private migrate(): void {
    const has = (t: string) => hasTable(this.sql, t);
    if (!has("hxoa_link")) return;
    this.sql.exec(`UPDATE ${HT.mapping} SET body = json_set(body, '$.binds', json_array(json_object('conn', json_extract(body, '$.conn'), 'ws', json_extract(body, '$.ws')))) WHERE json_extract(body, '$.binds') IS NULL`);
    const login = has("hxoa_login");
    this.sql.exec(`INSERT OR IGNORE INTO ${HT.links} (grant, conn, tok, ws, base, sealed, u) SELECT l.grant, l.conn, l.tok, '', ${login ? "COALESCE(g.base, ''), COALESCE(g.sealed, '')" : "'', ''"}, l.u FROM hxoa_link l ${login ? "LEFT JOIN hxoa_login g ON g.grant = l.grant" : ""}`);
    this.dropAll();
    this.sql.exec("DROP TABLE hxoa_link");
    if (login) this.sql.exec("DROP TABLE hxoa_login");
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

  // ctx/me 取自映射与连接令牌 (群议题 #22727): 写了就告诉读副本作废, 带 grant 只作废那一把
  onWrite?: (grant?: string) => void;

  put(m: Mapping): void {
    // 内容没变不算写 (#1794): 不让全部读副本白作废 ctx/me
    const w = this.sql.exec(`INSERT INTO ${HT.mapping} (skey, u, body) VALUES (?, ?, ?) ON CONFLICT (skey) DO UPDATE SET u = excluded.u, body = excluded.body WHERE u IS NOT excluded.u OR body IS NOT excluded.body`, mappingScopeKey(m.scope), m.owner, JSON.stringify(m)).rowsWritten;
    if (w > 0) this.onWrite?.();
  }

  clear(scope: MappingScope): boolean {
    const ok = this.sql.exec(`DELETE FROM ${HT.mapping} WHERE skey = ?`, mappingScopeKey(scope)).rowsWritten > 0;
    if (ok) this.onWrite?.();
    return ok;
  }

  /** 还有映射用这条接入吗 (最后一条删掉时关推送)。 */
  usesConn(conn: string): boolean {
    return this.sql.exec(`SELECT 1 FROM ${HT.mapping} m WHERE EXISTS (SELECT 1 FROM json_each(m.body, '$.binds') WHERE json_extract(value, '$.conn') = ?) LIMIT 1`, conn).toArray().length > 0;
  }

  /** 记一把连接令牌 (颁发时每个绑定一把, 连同用外接令牌明文封好的密钥)。 */
  link(l: LinkInput, owner: string): void {
    this.linkMany([l], owner);
  }

  /** 一次记几把 (#2217): 一把授权的各绑定令牌先全写进关联表, link_all 与各接入的 conn_tok 只重算写回一次, 不再每把各写一遍。 */
  linkMany(ls: readonly LinkInput[], owner: string): void {
    if (!ls.length) return;
    for (const grant of new Set(ls.map((l) => l.grant))) this.onWrite?.(grant);
    for (const l of ls) {
      this.sql.exec(
        `INSERT INTO ${HT.links} (grant, conn, tok, ws, base, sealed, u) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (grant, conn, tok) DO UPDATE SET ws = excluded.ws, base = excluded.base, sealed = excluded.sealed, u = excluded.u`,
        l.grant, l.conn, l.tok, l.ws ?? "", l.base ?? "", l.sealed ?? "", owner,
      );
    }
    this.patch(ls);
  }

  /** 这条 hxoa 接入上某个连接令牌对应的授权; 不是经映射接入的返回 null。 */
  linkOf(conn: string, tok: string): AgentLink | null {
    let m = this.byConn.get(conn);
    if (!m) {
      const saved = this.sql.exec<{ map: string }>(`SELECT map FROM ${HT.connTok} WHERE conn = ?`, conn).toArray()[0];
      m = toMap(conn, saved ? (JSON.parse(saved.map) as [string, string][]) : this.tokGrants(conn));
      this.byConn.set(conn, m);
    }
    const r = m.get(tok);
    return r ? { ...r } : null;
  }

  /** 从关联表重算这条接入每个令牌 grant 最小的一条, 写回 conn_tok (#1555)。 */
  private tokGrants(conn: string): [string, string][] {
    const m = new Map<string, string>();
    for (const r of this.sql.exec<AgentLink>(`SELECT grant, conn, tok FROM ${HT.links} WHERE conn = ? ORDER BY tok, grant`, conn).toArray()) if (!m.has(r.tok)) m.set(r.tok, r.grant);
    const pairs = [...m];
    this.sql.exec(`INSERT INTO ${HT.connTok} (conn, map) VALUES (?, ?) ON CONFLICT (conn) DO UPDATE SET map = excluded.map`, conn, JSON.stringify(pairs));
    return pairs;
  }

  // 按接入 / 封存 / 全部列关联 (#1955): 从整份关联里挑 (冷唤醒读 link_all 1 行), 不再每次按条件读关联表; 顺序同原来走的索引
  links(conn: string): AgentLink[] {
    return this.flat().filter((r) => r.conn === conn).sort((a, b) => cmp(a.tok, b.tok) || cmp(a.grant, b.grant)).map(({ grant, conn, tok }) => ({ grant, conn, tok }));
  }

  private flat(): LinkRow[] {
    return [...this.grouped().values()].flat();
  }

  /** 这条授权的全部连接令牌 (每个绑定一把) 与它们所在接入的主人 (删令牌要用他的管理令牌)。 */
  linksByGrant(grant: string): LinkRow[] {
    return (this.grouped().get(grant) ?? []).map((r) => ({ ...r }));
  }

  /** 整份关联按令牌分组 (#1711): 内存有用内存; 没有读 link_all 那一行; 那行也没有 (从没算过或坏了) 整读关联表重算写回。 */
  private grouped(): Map<string, LinkRow[]> {
    const m = this.saved();
    if (m) return m;
    const rows = this.sql.exec<LinkRow>(`SELECT ${LINK_COLS} FROM ${HT.links} ORDER BY grant, conn, tok`).toArray().map((r) => ({ ...r }));
    const all = new Map<string, LinkRow[]>();
    for (const r of rows) (all.get(r.grant) ?? all.set(r.grant, []).get(r.grant)!).push(r);
    return this.saveAll(all);
  }

  /** 内存或 link_all 那一行里的整份关联; 都没有 (或那行坏了) 返回 null, 不整读关联表。 */
  private saved(): Map<string, LinkRow[]> | null {
    if (this.byGrant) return this.byGrant;
    const row = this.sql.exec<{ body: string }>(`SELECT body FROM ${HT.linkAll} WHERE k = 0`).toArray()[0];
    try {
      const rows = row ? (JSON.parse(row.body) as LinkRow[]) : null;
      if (!rows) return null;
      const m = new Map<string, LinkRow[]>();
      for (const r of rows) (m.get(r.grant) ?? m.set(r.grant, []).get(r.grant)!).push(r);
      return (this.byGrant = m);
    } catch {
      return null; // 坏了下次读时重算
    }
  }

  private saveAll(m: Map<string, LinkRow[]>): Map<string, LinkRow[]> {
    this.sql.exec(`INSERT INTO ${HT.linkAll} (k, body) VALUES (0, ?) ON CONFLICT (k) DO UPDATE SET body = excluded.body`, JSON.stringify([...m.values()].flat()));
    return (this.byGrant = m);
  }

  /**
   * 关联表改了这些 (授权, 接入, 令牌) (#1873): 整份关联只按主键重读改到的授权, conn_tok 只按 (conn, tok) 索引重算改到的令牌, 就地写回各自那一行。
   * 读的行数只跟改到的几把有关, 不跟关联总数走; 整份或那条接入从没算过 (没那行) 就不补, 留给下次读时算。
   */
  private patch(changed: readonly AgentLink[]): void {
    const all = this.saved();
    if (all) {
      for (const grant of new Set(changed.map((c) => c.grant))) {
        const rows = this.sql.exec<LinkRow>(`SELECT ${LINK_COLS} FROM ${HT.links} WHERE grant = ? ORDER BY conn, tok`, grant).toArray().map((r) => ({ ...r }));
        if (rows.length) all.set(grant, rows);
        else all.delete(grant);
      }
      this.saveAll(all);
    }
    const byConn = new Map<string, Set<string>>();
    for (const c of changed) (byConn.get(c.conn) ?? byConn.set(c.conn, new Set()).get(c.conn)!).add(c.tok);
    for (const [conn, toks] of byConn) this.patchConn(conn, toks);
  }

  private patchConn(conn: string, toks: Set<string>): void {
    let m = this.byConn.get(conn);
    if (!m) {
      const saved = this.sql.exec<{ map: string }>(`SELECT map FROM ${HT.connTok} WHERE conn = ?`, conn).toArray()[0];
      if (!saved) return;
      m = toMap(conn, JSON.parse(saved.map) as [string, string][]);
    }
    for (const tok of toks) {
      const first = this.sql.exec<{ grant: string }>(`SELECT grant FROM ${HT.links} WHERE conn = ? AND tok = ? ORDER BY grant LIMIT 1`, conn, tok).toArray()[0];
      if (first) m.set(tok, { grant: first.grant, conn, tok });
      else m.delete(tok);
    }
    this.byConn.set(conn, m);
    this.sql.exec(`INSERT INTO ${HT.connTok} (conn, map) VALUES (?, ?) ON CONFLICT (conn) DO UPDATE SET map = excluded.map`, conn, JSON.stringify([...m.values()].sort((a, b) => (a.tok < b.tok ? -1 : a.tok > b.tok ? 1 : 0)).map((r) => [r.tok, r.grant])));
  }

  /** 旧数据迁移 (#700 前): 整份与每条接入的结果都作废, 下次读时重算。 */
  private dropAll(): void {
    this.byGrant = null;
    this.byConn.clear();
    this.sql.exec(`DELETE FROM ${HT.linkAll} WHERE k = 0`);
    this.sql.exec(`DELETE FROM ${HT.connTok}`);
  }

  /** 经映射接入的授权才有; 派活与会话只看有没有, 取第一把。 */
  linkByGrant(grant: string): LinkRow | null {
    return this.linksByGrant(grant)[0] ?? null;
  }

  unlink(grant: string): void {
    this.onWrite?.(grant);
    const gone = this.sql.exec<AgentLink>(`DELETE FROM ${HT.links} WHERE grant = ? RETURNING grant, conn, tok`, grant).toArray().map((r) => ({ ...r }));
    if (gone.length) this.patch(gone);
  }

  /** 只删一把关联 (#749 撤权限时收回的那台)。 */
  dropLink(grant: string, conn: string, tok: string): void {
    this.onWrite?.(grant);
    if (this.sql.exec(`DELETE FROM ${HT.links} WHERE grant = ? AND conn = ? AND tok = ?`, grant, conn, tok).rowsWritten > 0) this.patch([{ grant, conn, tok }]);
  }

  markUnrevoked(conn: string, tok: string, owner: string): void {
    this.sql.exec(`INSERT INTO ${HT.unrevoked} (conn, tok, u) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`, conn, tok, owner);
  }

  unrevoked(conn: string): string[] {
    return this.sql.exec<{ tok: string }>(`SELECT tok FROM ${HT.unrevoked} WHERE conn = ?`, conn).toArray().map((r) => r.tok);
  }

  revokedNow(conn: string, tok: string): void {
    this.sql.exec(`DELETE FROM ${HT.unrevoked} WHERE conn = ? AND tok = ?`, conn, tok);
  }

  /** 这把令牌最新一轮会话 (派活只认它); 没派过活返回 null。 */
  session(grant: string): AgentSession | null {
    return this.sessions(grant, 1)[0] ?? null;
  }

  /** 正绑着网关上这个对话的授权 (#641): 每个授权只看最新一轮。 */
  grantsAt(gateway: string, accountId: string, projectId: string): string[] {
    return this.sql
      .exec<{ grant: string }>(`SELECT grant FROM ${HT.session} s WHERE gen = (SELECT MAX(gen) FROM ${HT.session} WHERE grant = s.grant) AND json_extract(body, '$.gateway') = ? AND json_extract(body, '$.accountId') = ? AND json_extract(body, '$.projectId') = ? AND json_extract(body, '$.endedAt') IS NULL`, gateway, accountId, projectId)
      .toArray()
      .map((r) => r.grant);
  }

  /** 全部轮次, 新的在前。 */
  sessions(grant: string, limit = -1): AgentSession[] {
    return this.sql.exec<Body>(`SELECT body FROM ${HT.session} WHERE grant = ? ORDER BY gen DESC LIMIT ?`, grant, limit).toArray().map((r) => JSON.parse(r.body) as AgentSession);
  }

  /** 写一轮 (新开或更新同一轮), 别的轮次不动。 */
  putSession(s: AgentSession, issuer: string): void {
    this.sql.exec(`INSERT INTO ${HT.session} (grant, gen, body, u) VALUES (?, ?, ?, ?) ON CONFLICT (grant, gen) DO UPDATE SET body = excluded.body`, s.grant, s.gen, JSON.stringify(s), issuer);
  }

  /** 外接令牌吊销了: 最新一轮标结束, 记录都留着。 */
  endSession(grant: string, now: number): void {
    const s = this.session(grant);
    if (s && !s.endedAt) this.sql.exec(`UPDATE ${HT.session} SET body = ? WHERE grant = ? AND gen = ?`, JSON.stringify({ ...s, endedAt: now }), grant, s.gen);
  }

  /** 全部经映射颁发的连接令牌 (hxoa#87 前颁发的补标临时用)。 */
  /** 落在某个工作区上的全部关联 (#1327 drop 清理用; ws 空的旧关联不算, 它跟映射第一个绑定走)。 */
  linksOnWs(conn: string, ws: string): LinkRow[] {
    // #1873: 从整份关联里挑 (冷唤醒读 1 行), 不再按 conn 读这条接入的全部关联再筛 ws
    return [...this.grouped().values()].flat().filter((r) => r.conn === conn && r.ws === ws).map((r) => ({ ...r }));
  }

  /** 封存过的关联 (清单或网页指引能解出明文的那些, #1327 唤醒扫已暴露令牌用)。 */
  sealedLinks(): LinkRow[] {
    const m = this.saved(); // 唤醒时调: 整份没算过不在这里重算 (init 不写), 照旧按条件读
    if (!m) return this.sql.exec<LinkRow>(`SELECT ${LINK_COLS} FROM ${HT.links} WHERE sealed <> ''`).toArray().map((r) => ({ ...r }));
    return [...m.values()].flat().filter((r) => r.sealed !== "").map((r) => ({ ...r }));
  }

  allLinks(): { conn: string; tok: string; u: string }[] {
    const m = this.saved(); // init 补标调: 同上, 整份没算过照旧整表 DISTINCT, 不写
    if (!m) return this.sql.exec<{ conn: string; tok: string; u: string }>(`SELECT DISTINCT conn, tok, u FROM ${HT.links}`).toArray();
    const seen = new Map<string, { conn: string; tok: string; u: string }>();
    for (const r of [...m.values()].flat()) seen.set(JSON.stringify([r.conn, r.tok, r.owner]), { conn: r.conn, tok: r.tok, u: r.owner });
    return [...seen.values()];
  }

  /** 这个账号的管理令牌发出去还没收回的连接令牌: 经映射颁发的与离线时没删成的。 */
  owned(uid: string): { conn: string; tok: string }[] {
    return this.sql.exec<{ conn: string; tok: string }>(`SELECT conn, tok FROM ${HT.links} WHERE u = ? UNION SELECT conn, tok FROM ${HT.unrevoked} WHERE u = ?`, uid, uid).toArray();
  }

  /** 账号删了: 他建的映射, 关联与待删一并清掉 (管理令牌是他的, 别人接不过去)。 */
  purge(uid: string): number {
    // #1873: 只按 u 索引删他的关联, 整份与 conn_tok 只改到他那几把 (原来清空 conn_tok 全部接入, 各自下次心跳整读重算)
    const gone = this.sql.exec<AgentLink>(`DELETE FROM ${HT.links} WHERE u = ? RETURNING grant, conn, tok`, uid).toArray().map((r) => ({ ...r }));
    if (gone.length) this.patch(gone);
    let n = gone.length;
    for (const t of [`${HT.mapping}`, `${HT.unrevoked}`, `${HT.session}`]) n += this.sql.exec(`DELETE FROM ${t} WHERE u = ?`, uid).rowsWritten;
    if (n > 0) this.onWrite?.();
    return n;
  }

  private byKeys(keys: string[]): Mapping[] {
    // 群所在三层的映射 (#22727): ctx/me 与列工作区每次都问, 只有本 DO 写, 按稳定结果读
    return this.parse(stable<Body>(this.sql, HT.mapping, `SELECT body FROM ${HT.mapping} WHERE skey IN (${keys.map(() => "?").join(", ")})`, ...keys));
  }

  private parse(rows: Body[]): Mapping[] {
    return rows.flatMap((r) => {
      const m = parseMapping(JSON.parse(r.body));
      return typeof m === "string" ? [] : [m];
    });
  }
}

const toMap = (conn: string, pairs: [string, string][]): Map<string, AgentLink> => new Map(pairs.map(([tok, grant]) => [tok, { grant, conn, tok }]));
