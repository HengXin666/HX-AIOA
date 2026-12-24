import { GH_MAX_OPS, type GhAuth, type GhOp, type GhRules } from "@hx-aioa/protocol";
import { hasTable } from "../schema";

// 存库的授权: token / refresh 都是密文
export type GhSecret = GhAuth & { token: string; refresh?: string; refreshExpires?: number };
type Row = { v: string };
const K_AUTH = "auth";
const K_RULES = "rules";
const K_GRANTS = "grants";
const K_OPS = "ops";
const K_PROV = "prov";
// #200 前只有主人一份的旧表, 第一次用到时整表归到主人名下后删掉
const LEGACY = "gh";
const TABLE = "gh_u";

/** 建表, 并把旧的单份数据 (只有主人在用) 一次性搬到主人名下; 只在插件服务第一次建时跑一次。 */
export function setupGhStore(sql: SqlStorage, owner: string): void {
  sql.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (u TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (u, k)) WITHOUT ROWID`);
  if (!hasTable(sql, LEGACY)) return;
  sql.exec(`INSERT OR IGNORE INTO ${TABLE} (u, k, v) SELECT ?, k, v FROM ${LEGACY}`, owner);
  sql.exec(`DROP TABLE ${LEGACY}`);
}

/** 授权了 GitHub 的账号 (定时同步与到期检查只看这些)。 */
export function ghAccounts(sql: SqlStorage): string[] {
  return sql.exec<{ u: string }>(`SELECT u FROM ${TABLE} WHERE k = ?`, K_AUTH).toArray().map((r) => r.u);
}

/** 一个账号的 GitHub 授权状态 (#200 起按账号独享): 令牌, 仓库规则, Agent 开关, 操作记录。 */
export class GhStore {
  constructor(
    private readonly sql: SqlStorage,
    readonly uid: string,
  ) {}

  private get<T>(k: string): T | null {
    const r = this.sql.exec<Row>(`SELECT v FROM ${TABLE} WHERE u = ? AND k = ?`, this.uid, k).toArray()[0];
    return r ? (JSON.parse(r.v) as T) : null;
  }

  private put(k: string, v: unknown): void {
    this.sql.exec(`INSERT INTO ${TABLE} (u, k, v) VALUES (?, ?, ?) ON CONFLICT(u, k) DO UPDATE SET v = excluded.v`, this.uid, k, JSON.stringify(v));
  }

  /** 停用并清除: 这个账号的令牌, 规则, Agent 开关, 操作记录全删; 返回删掉的行数。 */
  clear(): number {
    return this.sql.exec(`DELETE FROM ${TABLE} WHERE u = ?`, this.uid).rowsWritten;
  }

  secret(): GhSecret | null {
    return this.get<GhSecret>(K_AUTH);
  }

  setSecret(s: GhSecret | null): void {
    if (s) this.put(K_AUTH, s);
    else this.sql.exec(`DELETE FROM ${TABLE} WHERE u = ? AND k = ?`, this.uid, K_AUTH);
  }

  rules(): GhRules {
    return this.get<GhRules>(K_RULES) ?? {};
  }

  setRules(r: GhRules): void {
    this.put(K_RULES, r);
  }

  /** 开通 (#1212) 替接入人放行的仓库 (#1327): drop 清理时只收这些, 接入人自己加的不动。 */
  provisioned(): string[] {
    return this.get<string[]>(K_PROV) ?? [];
  }

  markProvisioned(repo: string, on: boolean): void {
    const rest = this.provisioned().filter((r) => r.toLowerCase() !== repo.toLowerCase());
    this.put(K_PROV, on ? [...rest, repo] : rest);
  }

  // 账号对自己每把 key 的明确开关; 没设过的按 "插件声明了依赖就默认开"
  grants(): Record<string, boolean> {
    return this.get<Record<string, boolean>>(K_GRANTS) ?? {};
  }

  setGrant(keyId: string, on: boolean): void {
    this.put(K_GRANTS, { ...this.grants(), [keyId]: on });
  }

  ops(): GhOp[] {
    return this.get<GhOp[]>(K_OPS) ?? [];
  }

  log(op: GhOp): void {
    this.put(K_OPS, [op, ...this.ops()].slice(0, GH_MAX_OPS));
  }
}
