import { BGM_CODE_BAD_STATE, BGM_CODE_BAD_TOKEN, BGM_CODE_OAUTH_OFF, BGM_CODE_UNAVAILABLE, BGM_CODE_UNLINKED, type BgmCollectionType, type BgmMine, type BgmProgress, type BgmReview, type BgmReply, type BgmStatus } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { seal, unseal } from "../gh/crypto";
import { ApiFail } from "../http";
import { BgmClient, BgmError, bgmReq, type OAuthApp } from "./client";
import { BgmPending, failed, landed, type Lazy, type Need } from "./lazy";
import { calendarOf, collectionsOf, searchOf } from "./model";
import { OAUTH_AUTHORIZE, REFRESH_AHEAD, STATE_TTL, TTL, VIA_OAUTH, VIA_PAT, WRITE_TIMEOUT_MS } from "./constants";
import type { BgmEpisodes } from "./episodes";
import type { BgmEp } from "./model";
import type { BgmRemind } from "./remind";
import { filterBody, filterKey, NO_FILTER, type SearchFilter } from "./filter";
import type { BgmStore, Link } from "./store";
import type { WbKind, WriteBack } from "./writeback";

export type BgmEnv = { secret: string; app: OAuthApp | null; now: () => number };

const SEARCH_KEY = "s:";
// 客户端直连交回的公开数据按账号另存, 不写进各账号共用的缓存
const MINE_KEY = "u:";
// 这个账号的收藏里有私密条目 (不带令牌看不到), 收藏只由服务端取
const PRIV_KEY = "p:";
const PRIV_TTL = 24 * 60 * 60_000;
const PRUNE_AFTER = 24 * 60 * 60_000;
// 清缓存 (#H2): 每个实例最多每小时一次 (原来每次搜索两遍); 详情类 (条目, 角色, 关联, 人物) 30 天没刷新的也清掉, 原来只进不出
const SWEEP_MS = 60 * 60_000;
const DETAIL_KEEP = 30 * 24 * 60 * 60_000;
const DETAIL_KEYS = ["d:", "r:", "rel:", "per:", "perw:"] as const;
const swept = new WeakMap<object, number>();
export const epsKey = (u: string, subject: number) => `e:${u}:${subject}`;
export const detailKey = (id: number) => `d:${id}`;
const mineKey = (u: string, subject: number) => `m:${u}:${subject}`;
// 密钥派生与 gh 插件分开命名空间, 同一个服务端 secret 派生不同的钥匙
const keyOf = (secret: string) => `bgm:${secret}`;
const randomState = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * bgm 番剧插件: 个人令牌为主 (#1069), 部署配了应用时也可跳转授权, 令牌按账号加密存; 只读接口读穿缓存,
 * TTL 内不打 bgm, bgm 失败时回旧数据并标出错, 没有旧数据才报 bgm_unavailable。
 */
export class BgmService {
  constructor(
    readonly store: BgmStore,
    readonly bgm: BgmClient,
    private readonly env: BgmEnv,
  ) {}

  /** 这次渲染不等出网 (#1097): 有它时缓存没命中不去取, 记进 lazy 并抛 BgmPending。 */
  lazy?: Lazy;

  /** 同一个服务, 但读缓存不出网; 只用于一次渲染。 */
  lazily(lazy: Lazy): BgmService {
    const s = Object.create(this) as BgmService;
    s.lazy = lazy;
    return s;
  }

  /** 单集状态 (#942): 插件创建时挂上, 有自己的待写表。 */
  eps?: BgmEpisodes;
  // 别人共享给我的片单 (#1192): 所有者与显示名; 插件创建时接上 ctx.shared, 单测不给时为空
  friends: (u: string) => { owner: string; name: string }[] = () => [];
  /** 今日更新提醒开关 (#956)。 */
  remind?: BgmRemind;
  /** 写回 bgm 放后台 (点击回包不等 bgm): 插件创建时挂上; 单测不挂时就地等完。 */
  later?: (job: Promise<unknown>) => void;
  /** 后台写回落定 (写上或留待写) 后推一次重取。 */
  settled: (u: string) => void = () => undefined;
  /** 写回状态 (待写回 / 写回失败 / 需重新授权 / 已同步, 次数与下次时间): 插件创建时挂上; 单测不挂时只有待写表。 */
  wb?: WriteBack;
  /** 在 at 时刻叫醒一次重写到期的待写 (插件接软闹钟, 单测可记下)。 */
  arm?: (at: number) => void;
  // 同账号同一部番的写回按发起顺序串行, 每次写本地最新的那份 (连点几次只多一次空跑)
  private readonly lanes = new Map<string, Promise<unknown>>();

  /** 排进这部番的串行队, 等它跑完。 */
  lane<T>(u: string, subject: number, job: () => Promise<T>): Promise<T> {
    const key = `${u}\n${subject}`;
    const run = (this.lanes.get(key) ?? Promise.resolve()).catch(() => undefined).then(job);
    this.lanes.set(key, run);
    void run.then(
      () => this.lanes.get(key) === run && this.lanes.delete(key),
      () => this.lanes.get(key) === run && this.lanes.delete(key),
    );
    return run;
  }

  /** 排进写回队: 有 later 放后台并立即回 queued (本地已记, 界面按待写叠上), 没写上的由写回状态排重试; 没有 later 就地等完。 */
  queue<T extends { synced: boolean }>(u: string, subject: number, job: () => Promise<T>, queued: T): Promise<T> {
    const run = this.lane(u, subject, job);
    if (!this.later) return run;
    this.later(run.then(
      () => this.settled(u),
      (e: unknown) => (console.error("bgm 后台写回失败:", e), this.settled(u)),
    ));
    return Promise.resolve(queued);
  }

  /** 这条写上了。 */
  synced(u: string, kind: WbKind, id: number, subject: number): void {
    this.wb?.ok(u, kind, id, subject);
  }

  /** 这条没写上: 记次数与原因, 还要重试的按下次时间排闹钟。 */
  missed(u: string, kind: WbKind, id: number, subject: number, e: BgmError): void {
    const r = this.wb?.failed(u, kind, id, subject, e);
    if (r?.state === "wait") this.arm?.(r.next);
  }

  /** 我的章节收藏, 按账号与条目缓存 (与在看同 5 分钟); 本地待写的 "看到第 n 集" 叠上去, 写回后不必重取。 */
  async episodes(u: string, subject: number): Promise<BgmReply<BgmEp[]>> {
    const r = await this.cached(epsKey(u, subject), u, TTL.collections, async () => this.bgm.episodes((await this.token(u)).token, subject));
    const p = this.store.pending(u).find((x) => x.subject === subject);
    return p ? { ...r, data: r.data.map((e, i) => (i < p.ep && !e.done ? { ...e, done: true } : e)) } : r;
  }

  /**
   * 写上之后就地改缓存 (不删, 下次打开不用等 bgm): 章节收藏换成 eps, 我的状态与收藏列表里这部的进度改成看过的集数。
   * eps 为 null 是只改了一集而章节缓存不在, 退回作废收藏缓存。
   */
  /** 一集写上了: 章节缓存在就改这一集再照上面改; 不在退回作废。 */
  landEp(u: string, subject: number, id: number, done: boolean): void {
    const known = this.store.cached(epsKey(u, subject));
    this.landEps(u, subject, known ? (JSON.parse(known.body) as BgmEp[]).map((e) => (e.id === id ? { ...e, done } : e)) : null);
  }

  private landEps(u: string, subject: number, eps: BgmEp[] | null): void {
    if (!eps) return this.store.dropCollections(u);
    this.store.putCache(epsKey(u, subject), u, this.env.now(), JSON.stringify(eps));
    const ep = eps.filter((e) => e.done).length;
    this.store.patchCache<BgmMine>(mineKey(u, subject), (m) => (m ? { ...m, ep } : m));
    this.store.patchCollections(u, (c) => (c.subject.id === subject ? { ...c, ep } : c));
  }

  /** 服务的时钟 (单测可拨), 界面拼今天的放送按它算。 */
  now(): number {
    return this.env.now();
  }

  status(u: string): BgmStatus {
    const l = this.store.link(u);
    const oauth = this.env.app !== null;
    if (!l) return { linked: false, oauth };
    const s: BgmStatus = { linked: true, via: l.via, user: l.user, oauth };
    if (l.exp) s.expiresAt = l.exp;
    return s;
  }

  private app(): OAuthApp {
    if (!this.env.app) throw new ApiFail(400, BGM_CODE_OAUTH_OFF, "服务端没配 BGM_CLIENT_ID / BGM_CLIENT_SECRET / BGM_REDIRECT_URI, 先用 PAT 连接");
    return this.env.app;
  }

  /** 发一次性 state, 给出 bgm 授权页地址; 回调页拿到 code 后调 callback。 */
  start(u: string): { url: string } {
    const app = this.app();
    const state = randomState();
    this.store.putState(state, u, this.env.now() + STATE_TTL);
    const q = new URLSearchParams({ client_id: app.id, response_type: "code", redirect_uri: app.redirect, state });
    return { url: `${OAUTH_AUTHORIZE}?${q}` };
  }

  async callback(u: string, code: string, state: string): Promise<BgmStatus> {
    const app = this.app();
    const s = this.store.takeState(state);
    if (!s || s.u !== u || s.exp < this.env.now()) throw new ApiFail(400, BGM_CODE_BAD_STATE, "授权已过期或不是这个账号发起的, 请重新授权");
    const g = await this.bgm.grant(app, { code, state }, this.env.now()).catch((e) => this.fail(e, BGM_CODE_BAD_TOKEN));
    const user = await this.bgm.me(g.access).catch((e) => this.fail(e, BGM_CODE_BAD_TOKEN));
    await this.save(u, { via: VIA_OAUTH, token: g.access, refresh: g.refresh, exp: g.exp, user });
    this.relinked(u);
    return this.status(u);
  }

  /** PAT 兜底: 先用它读一次 /v0/me, 能读才存。 */
  async putPat(u: string, token: string): Promise<BgmStatus> {
    const user = await this.bgm.me(token).catch((e) => this.fail(e, BGM_CODE_BAD_TOKEN));
    await this.save(u, { via: VIA_PAT, token, refresh: "", exp: 0, user });
    this.relinked(u);
    return this.status(u);
  }

  /** 重新连接后: 等授权的待写马上续写。 */
  private relinked(u: string): void {
    if (this.wb?.revive(u)) this.arm?.(this.env.now());
  }

  unlink(u: string): void {
    this.store.unlink(u);
  }

  private async save(u: string, l: Link): Promise<void> {
    const k = keyOf(this.env.secret);
    this.store.putLink(u, { ...l, token: await seal(k, l.token), refresh: l.refresh ? await seal(k, l.refresh) : "" });
  }

  /** 解开令牌; OAuth 令牌快到期且能续就先续。 */
  async token(u: string): Promise<{ token: string; user: string }> {
    const l = this.store.link(u);
    if (!l) throw new ApiFail(400, BGM_CODE_UNLINKED, "还没连接 bgm.tv");
    const k = keyOf(this.env.secret);
    const now = this.env.now();
    if (l.via === VIA_OAUTH && l.refresh && this.env.app && l.exp - now < REFRESH_AHEAD) {
      const g = await this.bgm.grant(this.env.app, { refresh: await unseal(k, l.refresh) }, now).catch(() => null);
      if (g) {
        await this.save(u, { ...l, token: g.access, refresh: g.refresh || (await unseal(k, l.refresh)), exp: g.exp });
        return { token: g.access, user: l.user };
      }
    }
    return { token: await unseal(k, l.token), user: l.user };
  }

  private fail(e: unknown, code: string): never {
    if (e instanceof BgmError) throw new ApiFail(e.status === 401 ? 400 : 502, e.status === 401 ? code : BGM_CODE_UNAVAILABLE, e.message);
    throw e;
  }

  /** 公开数据: 共用缓存与这个账号直连交回的一份里取新的。 */
  private hitOf(key: string, owner: string) {
    const shared = this.store.cached(key);
    const mine = !owner && this.lazy ? this.store.cached(`${MINE_KEY}${this.lazy.uid}:${key}`) : null;
    return mine && (!shared || mine.at > shared.at) ? mine : shared;
  }

  /**
   * 读穿缓存: 新鲜就不出网; 过期去取, 取不到回旧数据并带 error; 一份都没有才报错。
   * 渲染时 (lazy) 不出网: 有旧的先给旧的, 没有抛 BgmPending, 要取的记进 lazy 由渲染收尾去取。
   */
  private async cached<T>(key: string, owner: string, ttl: number, load: () => Promise<T>, ask?: Need["ask"]): Promise<BgmReply<T>> {
    const now = this.env.now();
    const hit = this.hitOf(key, owner);
    if (hit && now - hit.at < ttl) return { data: JSON.parse(hit.body) as T, at: hit.at };
    if (this.lazy) {
      const f = this.lazy.want({ key, owner, load, ...(ask ? { ask } : {}) });
      if (hit) return { data: JSON.parse(hit.body) as T, at: hit.at, ...(f ? { stale: true as const, error: f.error } : {}) };
      if (f) return this.fail(new BgmError(f.status, f.error), BGM_CODE_BAD_TOKEN);
      throw new BgmPending();
    }
    try {
      const data = await load();
      this.store.putCache(key, owner, now, JSON.stringify(data));
      return { data, at: now };
    } catch (e) {
      if (!(e instanceof BgmError)) throw e;
      if (hit) return { data: JSON.parse(hit.body) as T, at: hit.at, stale: true, error: e.message };
      return this.fail(e, BGM_CODE_BAD_TOKEN);
    }
  }

  /** 渲染收尾里服务端自己取一条: 成功写缓存, bgm 失败记退避 (块上给错误与重试)。 */
  async run(uid: string, n: Need): Promise<void> {
    try {
      this.store.putCache(n.key, n.owner, this.env.now(), JSON.stringify(await n.load()));
      landed(uid, n.key);
    } catch (e) {
      failed(uid, n.key, { status: e instanceof BgmError ? e.status : 0, error: e instanceof Error ? e.message : String(e), at: this.env.now() });
    }
  }

  /** 客户端直连交回的数据入缓存: 账号自己的按原键, 公开的按账号另存。 */
  feed(uid: string, n: Need, data: unknown): void {
    this.store.putCache(n.owner ? n.key : `${MINE_KEY}${uid}:${n.key}`, n.owner || uid, this.env.now(), JSON.stringify(data));
    landed(uid, n.key);
  }

  /** 过期缓存按前缀清; 同一个存储每小时最多一次。 */
  private sweep(): void {
    const now = this.env.now();
    if (now - (swept.get(this.store) ?? -Infinity) < SWEEP_MS) return;
    swept.set(this.store, now);
    this.store.prune(SEARCH_KEY, now - PRUNE_AFTER);
    this.store.prune(MINE_KEY, now - PRUNE_AFTER);
    for (const p of DETAIL_KEYS) this.store.prune(p, now - DETAIL_KEEP);
  }

  calendar() {
    return this.cached("cal", "", TTL.calendar, this.bgm.calendar, { req: bgmReq.calendar(), parse: calendarOf });
  }

  search(keyword: string, limit: number, offset: number, f: SearchFilter = NO_FILTER) {
    this.sweep();
    const ask = { req: bgmReq.search(keyword, limit, offset, filterBody(f)), parse: searchOf };
    return this.cached(`${SEARCH_KEY}${limit}:${offset}:${filterKey(f)}${keyword}`, "", TTL.search, () => this.bgm.search(keyword, limit, offset, filterBody(f)), ask);
  }

  /** 收藏: 不带令牌能看全的账号交给客户端直连 (公开收藏); 有私密条目或一天里还没核过的由服务端带令牌取。 */
  async collections(u: string, type: number | undefined, limit: number, offset: number) {
    const key = `c:${u}:${type ?? 0}:${limit}:${offset}`;
    const user = this.store.link(u)?.user;
    const priv = this.store.cached(`${PRIV_KEY}${u}`);
    // 一天里先由服务端带令牌取一次, 确认没有私密条目, 之后才交给客户端直连
    const open = user && priv && this.env.now() - priv.at < PRIV_TTL && priv.body === "false";
    return this.cached(
      key,
      u,
      TTL.collections,
      async () => {
        const t = await this.token(u);
        const r = await this.bgm.collections(t.token, t.user, type, limit, offset);
        this.store.putCache(`${PRIV_KEY}${u}`, u, this.env.now(), String(r.priv));
        return r.page;
      },
      open ? { req: bgmReq.collections(user, type, limit, offset), parse: collectionsOf } : undefined,
    );
  }

  /**
   * 看完第 ep 集 (#927): 先记本地待写再写回 bgm, 写上了清待写并作废收藏缓存;
   * bgm 没写上留着待写 (synced false), 授权失效抛 bad_token, 待写同样留着; 不带 ep 就是重试这部番的待写。
   */
  async progress(u: string, subject: number, ep?: number): Promise<BgmProgress> {
    if (!this.store.link(u)) throw new ApiFail(400, BGM_CODE_UNLINKED, "还没连接 bgm.tv");
    const have = this.store.pending(u).find((p) => p.subject === subject);
    const target = ep ?? have?.ep;
    if (!target) throw new ApiFail(400, CODE_BAD_REQUEST, "这部番没有待写回的进度");
    this.store.putPending(u, { subject, ep: target, at: this.env.now(), error: have?.error ?? "" });
    this.wb?.queued(u, "p", subject, subject);
    return this.queue(
      u,
      subject,
      async () => {
        const cur = this.store.pending(u).find((p) => p.subject === subject);
        return cur ? this.flush(u, subject, cur.ep) : { subject, ep: target, synced: true };
      },
      { subject, ep: target, synced: true },
    );
  }

  /** 把待写的进度都再写一次; 授权失效直接抛, 其余逐部记结果。 */
  async retryAll(u: string): Promise<BgmProgress[]> {
    const out: BgmProgress[] = [];
    for (const p of this.store.pending(u)) out.push(await this.flush(u, p.subject, p.ep));
    return out;
  }

  /** 把这部番的进度写到第 ep 集 (写回队列重写时也用)。 */
  async flush(u: string, subject: number, ep: number): Promise<BgmProgress> {
    try {
      const t = await this.token(u);
      const eps = await this.bgm.episodes(t.token, subject, WRITE_TIMEOUT_MS);
      if (eps.length < ep) {
        this.store.dropPending(u, subject, ep);
        this.wb?.drop(u, "p", subject);
        throw new ApiFail(400, CODE_BAD_REQUEST, `bgm.tv 上这部番只有 ${eps.length} 集正片`);
      }
      const todo = eps.slice(0, ep).filter((e) => !e.done).map((e) => e.id);
      if (todo.length) await this.bgm.markWatched(t.token, subject, todo);
      this.store.dropPending(u, subject, ep);
      this.landEps(u, subject, eps.map((e, i) => (i < ep ? { ...e, done: true } : e)));
      if (!this.store.pending(u).some((p) => p.subject === subject)) this.synced(u, "p", subject, subject);
      return { subject, ep, synced: true };
    } catch (e) {
      if (!(e instanceof BgmError)) throw e;
      const cur = this.store.pending(u).find((p) => p.subject === subject);
      if (!cur || cur.ep <= ep) this.store.putPending(u, { subject, ep, at: cur?.at ?? this.env.now(), error: e.message });
      this.missed(u, "p", subject, subject, e);
      if (e.status === 401) throw new ApiFail(400, BGM_CODE_BAD_TOKEN, "Bangumi 授权失效了, 进度先记在本地, 重新连接后再写回");
      return { subject, ep, synced: false, error: e.message };
    }
  }
  /** 条目详情 (#939): 公开, 按条目缓存 1 天。 */
  detail(id: number) {
    return this.cached(detailKey(id), "", TTL.detail, () => this.bgm.subject(id));
  }

  /** 角色与声优 (#960): 公开, 按条目缓存 1 天 (与详情同)。 */
  cast(id: number) {
    return this.cached(`r:${id}`, "", TTL.detail, () => this.bgm.characters(id));
  }

  /** 我对这部番的收藏, 按账号缓存 5 分钟 (与在看列表同); 没连接是 null。 */
  async mine(u: string, subject: number): Promise<BgmReply<BgmMine>> {
    if (!this.store.link(u)) return { data: null, at: this.env.now() };
    return this.cached(`m:${u}:${subject}`, u, TTL.collections, async () => {
      const t = await this.token(u);
      return this.bgm.mine(t.token, t.user, subject);
    });
  }

  /**
   * 设收藏状态 (#939): 先记本地待写再写回 bgm, 写上了清待写并作废在看与我的状态缓存;
   * bgm 没写上留着待写 (synced false), 授权失效抛 bad_token, 待写同样留着。
   */
  async collect(u: string, subject: number, type: number): Promise<{ synced: boolean; error?: string }> {
    if (!this.store.link(u)) throw new ApiFail(400, BGM_CODE_UNLINKED, "还没连接 bgm.tv");
    this.store.putWant(u, { subject, type, at: this.env.now(), error: "" });
    this.wb?.queued(u, "w", subject, subject);
    return this.queue(u, subject, () => this.flushWant(u, subject), { synced: true });
  }

  /** 把这部本地待写的收藏状态写回 (没有就当写上了); 写上改我的状态缓存, 收藏列表作废 (分页签变了)。 */
  async flushWant(u: string, subject: number): Promise<{ synced: boolean; error?: string }> {
    const w = this.store.wants(u).find((x) => x.subject === subject);
    if (!w) return (this.synced(u, "w", subject, subject), { synced: true });
    const type = w.type as BgmCollectionType;
    try {
      const t = await this.token(u);
      await this.bgm.collect(t.token, subject, type);
      this.store.dropWant(u, subject, type);
      this.store.moveCollection(u, subject, type);
      this.store.patchCache<BgmMine>(mineKey(u, subject), (m) => (m ? { ...m, type } : undefined));
      if (!this.store.wants(u).some((x) => x.subject === subject)) this.synced(u, "w", subject, subject);
      return { synced: true };
    } catch (e) {
      if (!(e instanceof BgmError)) throw e;
      this.store.putWant(u, { ...w, error: e.message });
      this.missed(u, "w", subject, subject, e);
      if (e.status === 401) throw new ApiFail(400, BGM_CODE_BAD_TOKEN, "Bangumi 授权失效了, 收藏状态先记在本地, 重新连接后再写回");
      return { synced: false, error: e.message };
    }
  }
  /**
   * 写我的评价 (#947): 先记本地待写再 PATCH bgm 收藏, 写上了清待写并作废我的状态缓存;
   * 没收藏 (404) 清待写并报错, 别的失败留着 (synced false), 授权失效抛 bad_token, 待写同样留着。
   */
  async review(u: string, subject: number, r: BgmReview): Promise<{ synced: boolean; error?: string }> {
    if (!this.store.link(u)) throw new ApiFail(400, BGM_CODE_UNLINKED, "还没连接 bgm.tv");
    this.store.putReview(u, { subject, rate: r.rate, comment: r.comment, tags: r.tags, at: this.env.now(), error: "" });
    this.wb?.queued(u, "r", subject, subject);
    const at = this.env.now();
    return this.queue(u, subject, () => this.flushReview(u, subject, { r, at }), { synced: true });
  }

  /** 把这部本地待写的评价写回 (没有就当写上了; mine 是这次点的, 带着仅自己可见); 写上改我的状态缓存。 */
  async flushReview(u: string, subject: number, mine?: { r: BgmReview; at: number }): Promise<{ synced: boolean; error?: string }> {
    const d = this.store.review(u, subject);
    if (!d) return (this.synced(u, "r", subject, subject), { synced: true });
    const r: BgmReview = mine?.r ?? { rate: d.rate, comment: d.comment, tags: d.tags };
    try {
      const t = await this.token(u);
      await this.bgm.review(t.token, subject, r);
      this.store.dropReview(u, subject, mine?.at ?? d.at);
      if (!this.store.review(u, subject)) this.synced(u, "r", subject, subject);
      this.store.patchCache<BgmMine>(mineKey(u, subject), (m) => (m ? { ...m, rate: r.rate, comment: r.comment, tags: r.tags, ...(r.private === undefined ? {} : { private: r.private }) } : undefined));
      return { synced: true };
    } catch (e) {
      if (!(e instanceof BgmError)) throw e;
      if (e.status === 404) {
        this.store.dropReview(u, subject);
        this.wb?.drop(u, "r", subject);
        throw new ApiFail(400, CODE_BAD_REQUEST, "这部番还没收藏, 先加入想看或在看再评价");
      }
      this.store.putReview(u, { ...d, error: e.message });
      this.missed(u, "r", subject, subject, e);
      if (e.status === 401) throw new ApiFail(400, BGM_CODE_BAD_TOKEN, "Bangumi 授权失效了, 评价先记在本地, 重新连接后再写回");
      return { synced: false, error: e.message };
    }
  }
}
