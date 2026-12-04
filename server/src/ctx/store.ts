import { CTX_ID_PREFIX, CTX_TOKEN_PREFIX, type CtxFilter, type CtxGrant, type CtxGrantCreate } from "@hx-aioa/protocol";
import { randomId, randomSecret, sha256 } from "../auth";
import { CTX_PREFIX_SHOWN, CTX_USED_GAP_MS, DAY_MS } from "./constants";

type BodyRow = { body: string };
const EXPIRES = "json_extract(body, '$.expires')";

// 外接令牌只存 hash (同 registry.ts), 过滤器按账号存; 两张表只在颁发, 吊销, 改过滤器时写
export class CtxStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_grant (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, uid TEXT NOT NULL, body TEXT NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS ctx_grant_uid ON ctx_grant (uid)");
    sql.exec("CREATE TABLE IF NOT EXISTS ctx_filter (uid TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (uid, id))");
  }

  async issue(uid: string, req: CtxGrantCreate & { ttlDays: number }, now = Date.now()): Promise<{ grant: CtxGrant; token: string }> {
    const token = randomSecret(CTX_TOKEN_PREFIX);
    const grant: CtxGrant = {
      id: randomId(CTX_ID_PREFIX),
      name: req.name,
      uid,
      scope: req.scope,
      perms: [...req.perms],
      triggers: req.triggers?.length ? [...req.triggers] : ["mention"],
      prefix: token.slice(0, CTX_PREFIX_SHOWN),
      created: now,
      expires: now + req.ttlDays * DAY_MS,
    };
    if (req.filter) grant.filter = req.filter;
    if (req.mention) grant.mention = req.mention;
    this.sql.exec("INSERT INTO ctx_grant (id, hash, uid, body) VALUES (?, ?, ?, ?)", grant.id, await sha256(token), uid, JSON.stringify(grant));
    return { grant, token };
  }

  /** 明文令牌换成授权; 过期当不存在, 最近使用最多 10 分钟写一次。 */
  async bySecret(token: string, client: string | null, now = Date.now()): Promise<CtxGrant | null> {
    if (!token.startsWith(CTX_TOKEN_PREFIX)) return null;
    const row = this.sql.exec<BodyRow>("SELECT body FROM ctx_grant WHERE hash = ?", await sha256(token)).toArray()[0];
    if (!row) return null;
    const g = JSON.parse(row.body) as CtxGrant;
    if (g.expires <= now) return null;
    if (!g.used || now - g.used > CTX_USED_GAP_MS) {
      g.used = now;
      if (client) g.client = client;
      this.sql.exec("UPDATE ctx_grant SET body = ? WHERE id = ?", JSON.stringify(g), g.id);
    }
    return g;
  }

  grant(id: string): CtxGrant | null {
    const row = this.sql.exec<BodyRow>("SELECT body FROM ctx_grant WHERE id = ?", id).toArray()[0];
    return row ? (JSON.parse(row.body) as CtxGrant) : null;
  }

  grants(uid: string): CtxGrant[] {
    return this.sql.exec<BodyRow>("SELECT body FROM ctx_grant WHERE uid = ? ORDER BY id", uid).toArray().map((r) => JSON.parse(r.body) as CtxGrant);
  }

  /** 没过期的; 过期的由每天的清理删掉。 */
  live(now = Date.now()): CtxGrant[] {
    return this.sql.exec<BodyRow>(`SELECT body FROM ctx_grant WHERE ${EXPIRES} > ? ORDER BY id`, now).toArray().map((r) => JSON.parse(r.body) as CtxGrant);
  }

  /** 每天的清理 cron: 删掉过期的令牌, 返回删了几把。 */
  prune(now = Date.now()): number {
    return this.sql.exec(`DELETE FROM ctx_grant WHERE ${EXPIRES} <= ?`, now).rowsWritten;
  }

  update(g: CtxGrant): void {
    this.sql.exec("UPDATE ctx_grant SET body = ? WHERE id = ?", JSON.stringify(g), g.id);
  }

  revoke(uid: string, id: string): boolean {
    return this.sql.exec("DELETE FROM ctx_grant WHERE id = ? AND uid = ?", id, uid).rowsWritten > 0;
  }

  filter(uid: string, id: string): CtxFilter | null {
    const row = this.sql.exec<BodyRow>("SELECT body FROM ctx_filter WHERE uid = ? AND id = ?", uid, id).toArray()[0];
    return row ? (JSON.parse(row.body) as CtxFilter) : null;
  }

  filters(uid: string): CtxFilter[] {
    return this.sql.exec<BodyRow>("SELECT body FROM ctx_filter WHERE uid = ? ORDER BY id", uid).toArray().map((r) => JSON.parse(r.body) as CtxFilter);
  }

  saveFilter(uid: string, f: CtxFilter): void {
    this.sql.exec("INSERT INTO ctx_filter (uid, id, body) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET body = excluded.body", uid, f.id, JSON.stringify(f));
  }

  deleteFilter(uid: string, id: string): boolean {
    return this.sql.exec("DELETE FROM ctx_filter WHERE uid = ? AND id = ?", uid, id).rowsWritten > 0;
  }
}
