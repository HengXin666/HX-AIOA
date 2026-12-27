import type { GithubBinding, GithubProfile, GithubSyncResult } from "@hx-aioa/protocol";
import type { Env } from "../env";
import type { Registry } from "../registry";
import { GithubAcct, HEAT_CRON_PAGES, SYNC_SHARE } from "./acct";
import { obj } from "./map";
import { type Kv, acctSuffix, nsKv } from "./ns";
import { fetchProfile } from "./profile-fetch";
import { UserSecrets } from "./secrets";
import { GH_TABLES, githubSchema } from "./store";
import { hasTable } from "../schema";

const MIN_MS = 60_000;
// 个人信息页的 GitHub 摘要内存缓存 10 分钟, 每次 2 个 GitHub 调用
const PROFILE_TTL_MS = 10 * MIN_MS;
// 一次 cron 最多同步几个账号 (按最久没同步的先来), 子请求额度按这些账号平分; 其余下一轮再同步
const MAX_ACCOUNTS_PER_RUN = 3;
// 同一轮先跑过整份同步时, 快照每个账号只给 1 个子请求, 合起来不超过单次调用的子请求上限
export const SNAP_AFTER_SYNC = MAX_ACCOUNTS_PER_RUN;
// 账号的全部表 (#200, 子号带账号后缀): 删号时连表一起删
const ACCT_TABLES = [...GH_TABLES, "gh_activity", "gh_trend"];

/**
 * GitHub 接入 (#189, #200): 每个账号用自己绑定的令牌 (主人没绑定时用部署的 GITHUB_TOKEN 兜底),
 * 关注仓库, 动态, 走势, 热力图都按账号分开 (GithubAcct, 第一次用到才建)。定时同步只跑启用了且有令牌的账号。
 */
export class GithubService {
  readonly secrets: UserSecrets;
  private readonly profiles = new Map<string, { at: number; p: GithubProfile | null }>();
  private readonly accts = new Map<string, GithubAcct>();
  // 本实例已确认建好表的账号 (#1751): Hub 的 init 里确认, 之后构造 GithubAcct 不再碰表结构
  private readonly ready = new Set<string>();

  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    private readonly storage: Kv,
    private readonly registry: Registry,
    private readonly ownerId: () => string = () => "",
  ) {
    this.secrets = new UserSecrets(sql, () => env.TOKEN_SECRET || env.AUTH_TOKEN);
  }

  /** Hub 的 init 调 (#1751): 建过表的账号与启用了的账号把表与索引补齐, 新加的索引在这里第一次建; 空闲账号不建。 */
  schema(all: string[], enabled: string[]): void {
    for (const uid of new Set([this.ownerId(), ...all])) if (enabled.includes(uid) || this.has(uid)) this.prepare(uid);
  }

  // 建表只在 init 与账号第一次用 GitHub 时 (启用后第一次打开); 跑过的由 SchemaVer 跳过
  private prepare(uid: string): void {
    if (this.ready.has(uid)) return;
    githubSchema(this.sql, acctSuffix(uid, this.ownerId()));
    this.ready.add(uid);
  }

  /** 这个账号自己的 GitHub 数据。 */
  of(uid: string): GithubAcct {
    let a = this.accts.get(uid);
    if (a) return a;
    this.prepare(uid);
    const owner = uid === this.ownerId();
    const sfx = acctSuffix(uid, this.ownerId());
    a = new GithubAcct(this.sql, nsKv(this.storage, sfx), owner ? this.registry : null, uid, () => this.tokenOf(uid), sfx, () => (this.secrets.binding(uid).set ? "bound" : "deploy"));
    this.accts.set(uid, a);
    return a;
  }

  /** 账号自己的令牌; 主人没绑定时用部署的 GITHUB_TOKEN 兜底。 */
  async tokenOf(user: string): Promise<string | undefined> {
    const t = await this.secrets.token(user);
    if (t) return t;
    return user === this.ownerId() ? this.env.GITHUB_TOKEN || undefined : undefined;
  }

  // 换了令牌可能换了 GitHub 账号, 清掉这个账号按 login 缓存的东西
  private async changed(user: string): Promise<void> {
    this.profiles.delete(user);
    await this.of(user).resetLogin();
  }

  async bindToken(user: string, token: string, login: string, scopes: string[]): Promise<GithubBinding> {
    const b = await this.secrets.put(user, token, login, scopes);
    await this.changed(user);
    return b;
  }

  setShow(user: string, show: boolean): GithubBinding {
    this.profiles.delete(user);
    return this.secrets.setShow(user, show);
  }

  async unbind(user: string): Promise<void> {
    this.secrets.drop(user);
    await this.changed(user);
  }

  /** 个人信息页的 GitHub 摘要: 绑定了且没关展示; 主人没绑定时用兜底令牌。拉取失败返回 null。 */
  async profile(user: string, now = Date.now()): Promise<GithubProfile | null> {
    const b = this.secrets.binding(user);
    if (b.set ? !b.show : user !== this.ownerId()) return null;
    const hit = this.profiles.get(user);
    if (hit && now - hit.at < PROFILE_TTL_MS) return hit.p;
    const token = await this.tokenOf(user);
    if (!token) return null;
    const p = await fetchProfile(token).catch((e) => {
      console.error("个人信息页拉取 GitHub 失败:", user, e);
      return null;
    });
    this.profiles.set(user, { at: now, p });
    return p;
  }

  /** webhook: 发给启用了的账号里关注这个仓库的 (主人照旧收到就记; 子号只收自己同步到过的关注仓库); 返回收到的账号。 */
  async apply(kind: string, body: unknown, users: string[]): Promise<string[]> {
    const repo = String(obj(obj(body).repository).full_name ?? "");
    const got: string[] = [];
    for (const uid of users) {
      const a = this.of(uid);
      if (uid === this.ownerId() || (repo && (await a.watches(repo)))) {
        a.apply(kind, body);
        got.push(uid);
      }
    }
    return got;
  }

  /** 有令牌的账号, 最久没同步的在前。 */
  private async withToken(users: string[]): Promise<GithubAcct[]> {
    const have = await Promise.all(users.map(async (u) => ((await this.tokenOf(u)) ? u : null)));
    const list = have.filter((u): u is string => !!u).map((u) => this.of(u));
    const last = new Map(await Promise.all(list.map(async (a) => [a.uid, await a.lastSync()] as const)));
    return list.sort((a, b) => last.get(a.uid)! - last.get(b.uid)!);
  }

  /**
   * 定时同步 (#200): 只同步启用了且有令牌的账号, 一次最多 MAX_ACCOUNTS_PER_RUN 个, 子请求额度平分;
   * 只有一个账号时与 #200 前完全一样。没有可同步的账号返回 null (不读写任何账号的数据)。
   */
  async sync(users: string[], onSynced?: (uid: string) => void): Promise<GithubSyncResult | null> {
    const list = (await this.withToken(users)).slice(0, MAX_ACCOUNTS_PER_RUN);
    if (!list.length) return null;
    const share = Math.floor(SYNC_SHARE / list.length);
    const out: GithubSyncResult = { ok: true, repos: 0 };
    const errors: string[] = [];
    // 账号之间串行: 同时打开的出站连接有上限
    for (const a of list) {
      const r = await a.sync(share).catch((e: unknown) => ({ ok: false, repos: 0, error: e instanceof Error ? e.message : String(e) }) as GithubSyncResult);
      if (!r) continue;
      onSynced?.(a.uid);
      out.repos += r.repos;
      if (!r.ok) out.ok = false;
      if (r.error) errors.push(list.length > 1 ? `${a.uid}: ${r.error}` : r.error);
    }
    if (errors.length) out.error = errors.join("; ");
    return out;
  }

  /**
   * 只刷走势快照 (#2074): hxoad 新鲜的账号, 规则同 GithubAcct.sync 的走势; 一次最多 MAX_ACCOUNTS_PER_RUN 个, 串行, 子请求平分;
   * 都没到点返回 null。拉过就调 onSynced (失败也调: 界面要换上 "同步失败" 的提示)。
   */
  async snapTrend(users: string[], onSynced?: (uid: string) => void, budget = SYNC_SHARE): Promise<GithubSyncResult | null> {
    const list = (await this.withTrendDue(users)).slice(0, MAX_ACCOUNTS_PER_RUN);
    if (!list.length) return null;
    const share = Math.max(1, Math.floor(budget / list.length));
    const out: GithubSyncResult = { ok: true, repos: 0 };
    const errors: string[] = [];
    for (const a of list) {
      const r = await a.snapTrend(share).catch((e: unknown) => ({ ok: false, repos: 0, error: e instanceof Error ? e.message : String(e) }) as GithubSyncResult);
      if (!r) continue;
      onSynced?.(a.uid);
      if (!r.ok) out.ok = false;
      if (r.error) errors.push(`${a.uid}: ${r.error}`);
    }
    if (errors.length) out.error = errors.join("; ");
    return out;
  }

  /** 走势到点且有令牌的账号, 快照最旧的在前; 先看到点 (一次 KV 读), 没到点的不读令牌也不占名额。 */
  private async withTrendDue(users: string[], now = Date.now()): Promise<GithubAcct[]> {
    const due = (await Promise.all(users.map(async (u) => ({ a: this.of(u), ...(await this.of(u).trendDue(false, now)) })))).filter((x) => x.due);
    const have = await Promise.all(due.map(async (x) => ((await this.tokenOf(x.a.uid)) ? x : null)));
    return have.filter((x) => x !== null).sort((x, y) => (x.st.at ?? 0) - (y.st.at ?? 0)).map((x) => x.a);
  }

  /** 每天 cron 的热力图 (#134): 只跑启用了且有令牌的账号, 回填页数平分。 */
  async refreshHeatmap(tz: string, users: string[], onDone?: (uid: string) => void): Promise<number> {
    const list = await this.withToken(users);
    const budget = Math.max(1, Math.floor(HEAT_CRON_PAGES / Math.max(1, list.length)));
    for (const a of list) await a.refreshHeatmap(tz, Date.now(), budget).then(() => onDone?.(a.uid), (e) => console.error("热力图刷新失败:", a.uid, e));
    return list.length;
  }

  /** 这个账号建过表没有 (主人总算有); 没建过的停用清除与删号都不碰它, 免得为空账号建表。 */
  private has(uid: string): boolean {
    if (uid === this.ownerId() || this.accts.has(uid)) return true;
    return hasTable(this.sql, `gh_repo${acctSuffix(uid, this.ownerId())}`);
  }

  /** 停用插件并清除这个账号的 GitHub 数据 (令牌绑定另由个人设置管, 不在这里删)。 */
  purge(uid: string): Promise<number> {
    return this.has(uid) ? this.of(uid).purge() : Promise.resolve(0);
  }

  /** 删号 (#200): 清掉这个账号的数据与 KV, 再删掉它带后缀的表; 主人的表不删。 */
  async forget(uid: string): Promise<number> {
    if (!this.has(uid)) return 0;
    const n = await this.of(uid).purge();
    const sfx = acctSuffix(uid, this.ownerId());
    if (sfx) for (const t of ACCT_TABLES) this.sql.exec(`DROP TABLE IF EXISTS ${t}${sfx}`);
    this.accts.delete(uid);
    this.ready.delete(uid);
    return n;
  }
}
