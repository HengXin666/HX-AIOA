import { sha256 } from "../auth";
import { DAY_MS, LOGIN_TRUST_DAYS, LOGIN_TRUST_REFRESH_MS } from "./constants";

type AtRow = { at: number };

// 登录成功过的 IP (#330): 只存 用户名 + IP 的 hash; 分布式撞库把用户名全局计数打满时, 这些 IP 照常能登录。每天的清理删掉超过 30 天的
export class TrustedIps {
  private ready = false;

  constructor(private readonly sql: SqlStorage) {}

  /** 建表 (#1751): Hub 的 init 里先调一次, 之后的懒调由 SchemaVer 跳过。 */
  table(): void {
    if (this.ready) return;
    this.sql.exec("CREATE TABLE IF NOT EXISTS acct_login_ip (k TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID");
    this.ready = true;
  }

  private key = (name: string, ip: string) => sha256(`${name}\n${ip}`);

  /** 登录成功: 记下或续期, 一天内重复登录不再写。 */
  async note(name: string, ip: string, now: number): Promise<void> {
    if (!ip) return;
    this.table();
    const k = await this.key(name, ip);
    const row = this.sql.exec<AtRow>("SELECT at FROM acct_login_ip WHERE k = ?", k).toArray()[0];
    if (row && now - row.at < LOGIN_TRUST_REFRESH_MS) return;
    this.sql.exec("INSERT INTO acct_login_ip (k, at) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET at = excluded.at", k, now);
  }

  async has(name: string, ip: string, now: number): Promise<boolean> {
    if (!ip) return false;
    this.table();
    const row = this.sql.exec<AtRow>("SELECT at FROM acct_login_ip WHERE k = ?", await this.key(name, ip)).toArray()[0];
    return !!row && now - row.at < LOGIN_TRUST_DAYS * DAY_MS;
  }

  prune(now: number): number {
    this.table();
    return this.sql.exec("DELETE FROM acct_login_ip WHERE at <= ?", now - LOGIN_TRUST_DAYS * DAY_MS).rowsWritten;
  }
}
