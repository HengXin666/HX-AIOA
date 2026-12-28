import { ACCESS_PREFIX, REFRESH_PREFIX, type DeviceInput, type TokenPair, type UserPublic } from "@hx-aioa/protocol";
import { randomSecret } from "../auth";
import { CODE_NOT_CONFIGURED, CODE_RATE_LIMITED, CODE_UNAUTHORIZED, ERR_NEED_SECRET } from "../constants";
import { userHub } from "../bus/hub-bus";
import type { Env } from "../env";
import { ApiFail } from "../http";
import { ACCESS_TTL_SEC, ERR_BAD_REFRESH, ERR_TOO_MANY } from "./constants";
import { signAccess, verifyAccess } from "./crypto";
import { Directory } from "./directory";
import { LoginThrottle } from "./throttle";
import { TrustedIps } from "./trusted";

export type Session = { user: UserPublic; session: string };
// 断开会话的长连接: 母号的连接在主 Hub, 子号的在各自 DO
export type Kicker = (user: UserPublic, sessions: string[]) => Promise<void>;

export class Accounts {
  readonly dir: Directory;
  private readonly fails = new LoginThrottle();
  private readonly trusted: TrustedIps;
  // 由 Hub 接上: 用群邀请码注册时直接进群, 删号时退出所有群
  joinRoom?: (uid: string, code: string) => Promise<string>;
  onDelete?: (uid: string) => void;
  // 本人改了昵称或头像: 所在群的成员列表缓存要失效
  onProfile?: (uid: string) => void;
  // 不再是可用的管理员 (降为成员, 停用, 删号): 撤掉他的开发插件
  onRetire?: (uid: string) => Promise<void>;
  // 删号 (#200): 清掉它在每个插件下的数据与它自己的通知群
  onForget?: (uid: string) => Promise<unknown>;
  // 新账号注册成功: 给它补上主人设了默认启用的插件
  onCreate?: (uid: string) => unknown;
  // 母号建好后 (项目模型迁移要等它)
  onSetup?: (uid: string) => unknown;
  // 账号邀请可选的工作区 (#259, 不含新手村); 注册成功后加进邀请里的工作区
  inviteWorkspaces?: (uid: string | null, sys: boolean) => string[];
  onJoinWorkspaces?: (uid: string, workspaces: string[]) => void;

  constructor(
    sql: SqlStorage,
    private readonly env: Env,
    readonly kick: Kicker,
  ) {
    this.dir = new Directory(sql);
    this.trusted = new TrustedIps(sql);
  }

  setupCode(): string | undefined {
    return this.env.SETUP_CODE || undefined;
  }

  secret(): string {
    if (!this.env.TOKEN_SECRET) throw new ApiFail(503, CODE_NOT_CONFIGURED, ERR_NEED_SECRET);
    return this.env.TOKEN_SECRET;
  }

  // 新登录建会话, 刷新时传 session 轮换刷新令牌
  async issue(user: UserPublic, device?: DeviceInput, session?: string, now = Date.now()): Promise<TokenPair> {
    const secret = this.secret();
    const refresh = randomSecret(REFRESH_PREFIX);
    let sid = session;
    if (sid) await this.dir.rotate(sid, refresh, now);
    else sid = await this.dir.createSession(user.id, device, refresh, now);
    const access = await signAccess(secret, ACCESS_PREFIX, { u: user.id, s: sid, e: now + ACCESS_TTL_SEC * 1000 });
    return { access, refresh, expiresIn: ACCESS_TTL_SEC, session: sid, user };
  }

  // 宽限期内重放上一个刷新令牌也换出新的一对 (#2268)
  async refresh(token: string, now = Date.now()): Promise<TokenPair> {
    const row = token.startsWith(REFRESH_PREFIX) ? await this.dir.sessionByRefresh(token, now) : null;
    const user = row ? this.dir.user(row.user) : null;
    if (!row || !user || row.expires <= now || user.status !== "active") {
      if (row) this.dir.deleteSession(row.id);
      throw new ApiFail(401, CODE_UNAUTHORIZED, ERR_BAD_REFRESH);
    }
    return this.issue(user, undefined, row.id, now);
  }

  // 校验签名后仍查会话与用户状态, 吊销, 禁用, 改密码都立即生效
  async resolve(token: string): Promise<Session | null> {
    if (!token.startsWith(ACCESS_PREFIX) || !this.env.TOKEN_SECRET) return null;
    const claims = await verifyAccess(this.env.TOKEN_SECRET, ACCESS_PREFIX, token, Date.now());
    if (!claims) return null;
    const row = this.dir.session(claims.s);
    const user = row && row.user === claims.u ? this.dir.user(claims.u) : null;
    if (!user || user.status !== "active") return null;
    return { user, session: claims.s };
  }

  // 用户名 + IP 计失败次数 (#321); 只是用户名全局超限时, 30 天内从这个 IP 登录成功过的放行 (#330)
  async checkThrottle(name: string, ip: string, now = Date.now()): Promise<void> {
    const hit = this.fails.blocked(name, ip, now);
    if (hit === "pair" || (hit === "name" && !(await this.trusted.has(name, ip, now)))) throw new ApiFail(429, CODE_RATE_LIMITED, ERR_TOO_MANY);
  }

  recordFail(name: string, ip: string, now = Date.now()): void {
    this.fails.fail(name, ip, now);
  }

  /** 登录成功: 清这一对的失败计数, 记下这个 IP。 */
  async loggedIn(name: string, ip: string, now = Date.now()): Promise<void> {
    this.fails.clear(name, ip);
    await this.trusted.note(name, ip, now);
  }

  /** 每天的清理 cron: 删掉超过 30 天的登录 IP。 */
  pruneTrusted(now = Date.now()): number {
    return this.trusted.prune(now);
  }

  async revokeAll(user: UserPublic, except?: string): Promise<void> {
    const ids = this.dir.deleteSessions(user.id, except);
    if (ids.length) await this.kick(user, ids);
  }

  userHub(user: UserPublic): DurableObjectStub<import("../hub").Hub> {
    return userHub(this.env, user.id);
  }
}
