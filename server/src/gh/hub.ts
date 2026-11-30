import type { Env } from "../env";
import { GhService } from "./service";
import { ghAccounts, setupGhStore } from "./store";

/** GitHub 授权插件的服务 (#200): 每个账号一份 GhService, 第一次用到才建; 旧的单份数据第一次建时归到主人名下。 */
export class GhHub {
  private readonly accts = new Map<string, GhService>();

  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    owner: string,
  ) {
    setupGhStore(sql, owner);
  }

  // 设备码令牌会 8 小时过期, 没有 secret 续不了, 所以两项齐了才开设备码 (#115 #119)
  get deviceOk(): boolean {
    return !!(this.env.GH_CLIENT_ID && this.env.GH_CLIENT_SECRET);
  }

  of(uid: string): GhService {
    let s = this.accts.get(uid);
    if (!s) this.accts.set(uid, (s = new GhService(this.env, this.sql, uid)));
    return s;
  }

  /** 授权了 GitHub 的账号。 */
  authed(): string[] {
    return ghAccounts(this.sql);
  }

  /** 停用并清除: 只清这个账号的。 */
  purge(uid: string): number {
    const n = this.of(uid).purge();
    this.accts.delete(uid);
    return n;
  }
}
