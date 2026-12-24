import type { GithubBinding } from "@hx-aioa/protocol";
import { seal, unseal } from "../gh/crypto";

// #189: 第三方令牌按账号存库, AES-GCM 加密 (密钥由部署 secret 派生); kind 目前只有 github
export const SECRET_GITHUB = "github";

type Row = { value: string; login: string; scopes: string; show: number; at: number };

export class UserSecrets {
  constructor(
    private readonly sql: SqlStorage,
    private readonly secret: () => string,
  ) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS user_secret (user TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, login TEXT NOT NULL, scopes TEXT NOT NULL, show INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user, kind))",
    );
  }

  private row(user: string, kind: string): Row | undefined {
    return this.sql.exec<Row>("SELECT value, login, scopes, show, at FROM user_secret WHERE user = ? AND kind = ?", user, kind).toArray()[0];
  }

  binding(user: string, kind = SECRET_GITHUB): GithubBinding {
    const r = this.row(user, kind);
    if (!r) return { set: false, show: false };
    return { set: true, login: r.login, scopes: r.scopes ? r.scopes.split(",") : [], at: r.at, show: r.show === 1 };
  }

  async token(user: string, kind = SECRET_GITHUB): Promise<string | undefined> {
    const r = this.row(user, kind);
    if (!r) return undefined;
    try {
      return await unseal(this.secret(), r.value);
    } catch (e) {
      // 部署 secret 换过后旧密文解不开, 当作没绑定, 让用户重新填
      console.error("令牌解密失败:", user, kind, e);
      return undefined;
    }
  }

  async put(user: string, token: string, login: string, scopes: string[], kind = SECRET_GITHUB): Promise<GithubBinding> {
    const show = this.row(user, kind)?.show ?? 1;
    const at = Date.now();
    this.sql.exec(
      "INSERT INTO user_secret (user, kind, value, login, scopes, show, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user, kind) DO UPDATE SET value = excluded.value, login = excluded.login, scopes = excluded.scopes, show = excluded.show, at = excluded.at",
      user,
      kind,
      await seal(this.secret(), token),
      login,
      scopes.join(","),
      show,
      at,
    );
    return this.binding(user, kind);
  }

  setShow(user: string, show: boolean, kind = SECRET_GITHUB): GithubBinding {
    this.sql.exec("UPDATE user_secret SET show = ? WHERE user = ? AND kind = ?", show ? 1 : 0, user, kind);
    return this.binding(user, kind);
  }

  drop(user: string, kind = SECRET_GITHUB): void {
    this.sql.exec("DELETE FROM user_secret WHERE user = ? AND kind = ?", user, kind);
  }

  dropUser(user: string): void {
    this.sql.exec("DELETE FROM user_secret WHERE user = ?", user);
  }
}
