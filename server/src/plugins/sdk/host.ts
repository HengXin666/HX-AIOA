import { PERM_LOCATION, SERVICE_PREFIX, checkSense, gateViewPoll, satisfies, type SenseSpec, type SenseSyncFrame, type CoreEvent, type ExtPoint, type HookAdapter, type PluginChange, type PluginView, type ShareResource, type ViewFetched, type ViewReply } from "@hx-aioa/protocol";
import type { Core, ReqCtx, Route } from "../../core";
import type { Env } from "../../env";
import type { Timers } from "../../timers";
import { dataAcctOf } from "../who";
import { dropShareResource } from "../share-svc";
import { gateWith } from "./gate";
import { guardedFetch } from "./net";
import { notifyPlugin, unnotifyPlugin } from "./notify";
import { SenseStore } from "../sense-store";
import type { BoundAdvice, GrantPoint } from "../../ctx/grant-points";
import type { AopAcct } from "../../aop/types";
import { meterOf } from "../../sql-meter";
import { actOf, type PDataHooks, type PluginContext, type PluginRoute, type PushJob, type ServerPluginDef, type ServiceOf, type ViewArgs, type ViewAt, type ViewClient } from "./types";
import { pluginTablePrefix } from "./table";

type Defs = Record<string, ServerPluginDef<any>>;
const kind = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
// pipeline 改写只能保持原类型; 原来没有的字段 (可选字段) 可以补上, 但不能补成 null
const sameShape = (a: unknown, b: unknown) => (a === undefined ? b !== null : kind(a) === kind(b));
/** 插件处理函数可能是 async: 同步异常与异步拒绝都只记日志, 不影响别的插件与内核。 */
function guard(label: string, fn: () => unknown): void {
  try {
    const r = fn();
    if (r instanceof Promise) r.catch((e: unknown) => console.error(label, e));
  } catch (e) {
    console.error(label, e);
  }
}
type Pipe = "push.route" | "message.beforeSend";
// 同一插件同一界面的 everySec 告警每个实例只记一次, 免得每次渲染刷日志
const pollWarned = new Set<string>();

/**
 * 服务端插件宿主: 按登记表装配路由, 定时, webhook, 服务, 事件, pipeline 与推送通道。
 * 路由表, 定时, webhook, Hub 装配只认这一层, 不点名具体插件; 待办的存储与提醒 (core.todos / remind) 等存量引用见 #176 的不做清单。
 */
export class PluginHost<D extends Defs> {
  private readonly svc = new Map<string, unknown>();
  private readonly ctxs = new Map<string, PluginContext>();
  private readonly routed = new Map<string, Route[]>();
  private bound = false;

  constructor(
    readonly defs: D,
    private readonly env: Env,
    private readonly sql: SqlStorage,
    private readonly storage: DurableObjectStorage,
    private readonly core: () => Core,
    private readonly timers: Timers,
  ) {
    this.sense = new SenseStore(sql);
    // 插件表按前缀归插件计量 (#1442)
    meterOf(storage)?.owners.set(Object.keys(defs));
    for (const d of Object.values(defs)) if (d.timer?.soft) timers.declareSoft?.(d.timer.soft);
  }

  /** 手机感知的要求 (#223): ctx.sense 写, GET /sense 读。 */
  readonly sense: SenseStore;

  ids(): string[] {
    return Object.keys(this.defs);
  }

  has(id: string): boolean {
    return Object.hasOwn(this.defs, id);
  }

  private ctx(id: string): PluginContext {
    let c = this.ctxs.get(id);
    if (c) return c;
    const shipped = this.defs[id]?.manifest?.permissions ?? [];
    const perms = () => [...shipped, ...(this.core().kernel.get(id)?.manifest.permissions ?? [])];
    const prefix = pluginTablePrefix(id);
    // 每个账号自己的设置 (#200)
    const settings = (uid: string) => {
      const core = this.core();
      const decl = core.kernel.get(id)?.manifest.contributes?.settings ?? [];
      return Object.fromEntries(core.psettings.items(uid, id, decl).map((i) => [i.id, i.value]));
    };
    // 只能拿到自己清单 requires / optional 里声明过的服务
    const service = <T>(uid: string, name: string) => (this.grants(uid, id, name) ? this.service<T>(uid, name) : undefined);
    const shares = () => this.core().shares;
    const access = (uid: string, type: string, rid: string, owner = uid) => shares().access(id, uid, type, rid, owner);
    const shared = (uid: string, type: string) => shares().list().filter((s) => s.plugin === id && s.type === type && s.member === uid && s.state === "active").map((s) => ({ owner: s.owner, rid: s.rid, role: s.role }));
    const members = (owner: string, type: string, rid: string) => shares().list().filter((s) => s.plugin === id && s.owner === owner && s.type === type && s.rid === rid).map((s) => ({ uid: s.member, role: s.role, state: s.state }));
    const dropResource = (owner: string, type: string, rid: string) => dropShareResource(this.core(), id, owner, type, rid);
    const notify = (uid: string, n: Parameters<PluginContext["notify"]>[1]) => notifyPlugin(this.core(), id, uid, n);
    const unnotify = (uid: string, key: string) => unnotifyPlugin(this.core(), id, uid, key);
    const sense = async (uid: string, spec: SenseSpec | null) => {
      if (!perms().includes(PERM_LOCATION)) throw new Error(`ctx.sense 要在清单 permissions 里声明 ${PERM_LOCATION}`);
      const err = spec ? (checkSense(spec) ?? (this.hasView(id, spec.view) ? null : `插件没有界面 ${spec.view}`)) : null;
      if (err) throw new Error(err);
      this.sense.put(uid, id, spec);
      const core = this.core();
      core.sockets.toUser(uid, core.users.ownerId(), { t: "sense_sync" } satisfies SenseSyncFrame);
    };
    // 计量按插件分 (#1191): 插件拿到的存储每次调用都记在它名下; 没有计量 (单测) 时就是原存储
    const metered = meterOf(this.storage)?.tagged(id);
    c = { id, env: this.env, sql: metered?.sql ?? this.sql, storage: metered ?? this.storage, core: this.core, fetch: guardedFetch(id, perms), table: (n) => prefix + n, settings, service, timers: this.timers, access, shared, members, dropResource, notify, unnotify, sense };
    this.ctxs.set(id, c);
    return c;
  }

  /** 插件的服务实例, 第一次用到才建。 */
  get<K extends keyof D & string>(id: K): ServiceOf<D[K]> {
    if (!this.svc.has(id)) this.svc.set(id, this.defs[id]!.create(this.ctx(id)));
    return this.svc.get(id) as ServiceOf<D[K]>;
  }

  /** Hub 唤醒的 init 调 (#1751): 有账号启用的插件, 表结构在这里第一次执行 (没启用的照旧零开销); 一个插件出错只记日志。 */
  schema(): void {
    // 判启用也在 guard 里: 白名单坏行让内核装不起来时 (旧库), init 照样跑完, 插件表留给内核能装时的请求 (#1751)
    for (const [id, d] of Object.entries(this.defs)) if (d.schema) guard(`插件 ${id} 建表失败:`, () => this.on(id) && d.schema!(this.ctx(id), () => this.get(id)));
  }

  /** 给了 uid 看这个账号有没有启用; 不给看有没有任何账号启用 (定时任务, webhook 要不要跑)。只查内核内存。 */
  on(id: string, uid?: string): boolean {
    if (!this.has(id)) return false;
    return uid ? this.core().kernel.isEnabled(uid, id) : this.users(id).length > 0;
  }

  /**
   * 某个切点上的插件切面 (#578 P1 切点运行时 aop.run 组链用): accts 为 null 时任一账号启用就进链 (主体取不到的兼容路), 否则按账号逐段收,
   * 同一插件只排在最外那段; 段内按插件 id 排, 外层先拿到入参; 清单声明 (mode / writes / before / after / reach) 取 def.aspectMeta。
   */
  aspects<P extends GrantPoint>(point: P, accts?: readonly AopAcct[] | null): BoundAdvice<P>[] {
    const ids = this.ids()
      .sort()
      .filter((id) => this.defs[id]?.aspects?.[point]);
    const bind = (id: string, acct?: AopAcct, seg = 0): BoundAdvice<P> => ({
      plugin: id,
      ...(this.defs[id]!.aspectMeta?.[point] ?? {}),
      ...(acct ? { uid: acct.uid, via: acct.via, seg } : {}),
      run: (input, next, jp) => this.defs[id]!.aspects![point]!(this.get(id), { point, input, ...(jp ?? {}) }, next, this.ctx(id)),
    });
    if (!accts) return ids.filter((id) => this.on(id)).map((id) => bind(id));
    const seen = new Set<string>();
    return accts.flatMap((a, seg) => ids.filter((id) => !seen.has(id) && this.on(id, a.uid) && !!seen.add(id)).map((id) => bind(id, a, seg)));
  }

  /** 启用了这个插件的账号; 插件的定时任务与 webhook 只处理这些账号。 */
  users(id: string): string[] {
    const k = this.core().kernel;
    return k.accounts().filter((u) => k.isEnabled(u, id));
  }

  private reqOn(id: string, gate: PluginRoute["gate"], c: ReqCtx): boolean {
    if (gate === "none") return true;
    return c.core.kernel.isEnabled(dataAcctOf(c.core, c.who), id);
  }

  /** 某个插件的路由, 门控已包好 (每个 Hub 算一次)。 */
  routesOf(id: string): Route[] {
    const def = this.defs[id];
    if (!def) return [];
    let out = this.routed.get(id);
    if (!out) {
      // 按账号独享 (#200): 只看调用者所属账号的启用, 没有主人专属或子号只读
      out = (def.routes?.(this.ctx(id)) ?? []).map((r) => ({ ...r, plugin: id, handler: gateWith((c) => this.reqOn(id, r.gate ?? "account", c), r.handler) }));
      this.routed.set(id, out);
    }
    return out;
  }

  /** 全部插件的路由。 */
  routes(): Route[] {
    return this.ids().flatMap((id) => this.routesOf(id));
  }

  private async each(pick: (d: ServerPluginDef<any>) => ((svc: any, ctx: PluginContext) => unknown) | undefined): Promise<Record<string, unknown>> {
    const jobs = Object.entries(this.defs)
      .filter(([id, d]) => pick(d) && this.on(id))
      .map(async ([id, d]) => {
        try {
          return [id, await pick(d)!(this.get(id), this.ctx(id))] as const;
        } catch (e) {
          console.error(`插件 ${id} 定时任务失败:`, e);
          return [id, null] as const;
        }
      });
    return Object.fromEntries((await Promise.all(jobs)).filter(([, v]) => v !== undefined && v !== null));
  }

  halfHourly(): Promise<Record<string, unknown>> {
    return this.each((d) => d.cron?.halfHourly);
  }

  daily(): Promise<Record<string, unknown>> {
    return this.each((d) => d.cron?.daily);
  }

  /** 这次部署的代码实现了这个界面。 */
  hasView(plugin: string, view: string): boolean {
    return !!this.defs[plugin]?.views?.[view];
  }

  /** 画一个界面 (#209); 调用方已判过启用与清单声明。 */
  async view(plugin: string, view: string, uid: string, at?: ViewAt, client?: ViewClient): Promise<PluginView> {
    return this.polled(plugin, view, await this.defs[plugin]!.views![view]!.render(this.get(plugin), uid, this.ctx(plugin), at, client));
  }

  /** 定时重取只认清单 budget.viewPoll (#1189): 白名单清单优先, 没写用随部署的清单; 都没声明就丢掉 everySec。 */
  private polled(plugin: string, view: string, v: PluginView): PluginView {
    const listed = this.core().kernel.get(plugin)?.manifest.budget;
    const r = gateViewPoll(listed?.viewPoll ? listed : this.defs[plugin]?.manifest?.budget, v);
    const key = `${plugin}|${view}`;
    if (r.warn && !pollWarned.has(key)) {
      pollWarned.add(key);
      console.warn(`插件 ${plugin} 界面 ${view}: ${r.warn}`);
    }
    return r.view;
  }

  /** 这次部署的代码实现了这个通用动作 (#1170, 清单 actions 里不写 call 的)。 */
  hasAction(plugin: string, name: string): boolean {
    return !!this.defs[plugin]?.actions?.[name];
  }

  /** 执行通用动作; 调用方已判过启用, 清单声明与只读。 */
  async action(plugin: string, name: string, uid: string, args: Record<string, unknown>, req: ReqCtx): Promise<unknown> {
    return this.defs[plugin]!.actions![name]!(this.get(plugin), uid, args, req, this.ctx(plugin));
  }

  /** 界面上的动作: 界面 calls 里没列的直接 400 (#2272); 插件既没回新界面也没回 patch 就重画; 客户端没声明认得 patch (旧端) 时 patch 也换成整份界面。 */
  async act(plugin: string, view: string, uid: string, call: string, args: ViewArgs, at?: ViewAt, client?: ViewClient): Promise<ViewReply> {
    const r = (await actOf(this.defs[plugin]!.views![view]!, call)(this.get(plugin), uid, call, args, this.ctx(plugin), at, client)) ?? {};
    return r.view ? { ...r, view: this.polled(plugin, view, r.view) } : r.patch && client?.patch ? r : { ...r, patch: undefined, view: await this.view(plugin, view, uid, at, client) };
  }

  /** 客户端按界面 fetch 取回的回包 (#1097): 插件没写 fetched 就丢掉, 照常重画。 */
  async fetched(plugin: string, view: string, uid: string, got: ViewFetched, client?: ViewClient): Promise<ViewReply> {
    const def = this.defs[plugin]!.views![view]!;
    const r = (await def.fetched?.(this.get(plugin), uid, got, this.ctx(plugin), client)) ?? {};
    return r.view ? { ...r, view: this.polled(plugin, view, r.view) } : { ...r, view: await this.view(plugin, view, uid, undefined, client) };
  }

  /** 插件自己 pdata 集合的附加规则 (没有就是 undefined)。 */
  pdataHooks(plugin: string): PDataHooks | undefined {
    return this.defs[plugin]?.pdata;
  }

  /** 这次部署的代码实现了共享 (def.shares)。 */
  sharable(plugin: string): boolean {
    return !!this.defs[plugin]?.shares;
  }

  /** 共享资源的标题; 插件没实现或资源没了返回 null。 */
  shareTitle(plugin: string, owner: string, type: string, rid: string): string | null {
    const def = this.defs[plugin]?.shares;
    if (!def) return null;
    try {
      return def.title(this.get(plugin), owner, type, rid);
    } catch (e) {
      console.error(`插件 ${plugin} 共享标题出错:`, e);
      return null;
    }
  }

  /** 所有者这类可共享的资源 (内核共享面板列出来选)。 */
  shareList(plugin: string, owner: string, type: string): ShareResource[] {
    const def = this.defs[plugin]?.shares;
    if (!def) return [];
    try {
      return def.list(this.get(plugin), owner, type);
    } catch (e) {
      console.error(`插件 ${plugin} 共享资源列表出错:`, e);
      return [];
    }
  }

  /** 只发给一个插件的内核事件 (core.share.changed)。 */
  publishFor(plugin: string, uid: string, event: CoreEvent, payload: unknown): number {
    this.bind();
    return this.core().kernel.publishFor(plugin, uid, event, payload);
  }

  /** Hub 唤醒后调一次: 有 boot 的插件建服务并跑它。 */
  boot(): void {
    for (const [id, d] of Object.entries(this.defs)) if (d.boot) guard(`插件 ${id} 启动失败:`, () => d.boot!(this.get(id), this.ctx(id)));
  }

  /** 闹钟到点: 归哪个插件就交给它, 返回是否认领。 */
  async timer(name: string): Promise<boolean> {
    for (const [id, d] of Object.entries(this.defs)) {
      if (!d.timer?.names.some((n) => name === n || name.startsWith(`${n}:`))) continue;
      await d.timer.fire(this.get(id), name, this.ctx(id));
      return true;
    }
    return false;
  }

  /** webhook 要不要收: 有插件声明独占这个 adapter 而它没启用时不收。 */
  hookOpen(adapter: HookAdapter): boolean {
    return Object.entries(this.defs).every(([id, d]) => !d.hooks?.[adapter]?.owns || this.on(id));
  }

  hook(adapter: HookAdapter, body: unknown, headers: Headers): void {
    for (const [id, d] of Object.entries(this.defs)) {
      const h = d.hooks?.[adapter];
      if (!h || !this.on(id)) continue;
      guard(`插件 ${id} 处理 webhook 失败:`, () => h.on(this.get(id), body, headers, this.ctx(id)));
    }
  }

  /** 插件变了: 先调它自己的生命周期钩子, 启用 / 停用再发内核事件给其它插件。 */
  changed(id: string, uid: string, change: PluginChange): void {
    const fn = this.defs[id]?.changed;
    if (fn) guard(`插件 ${id} 处理变化失败:`, () => fn(this.get(id), uid, change, this.ctx(id)));
    // 撤销放行对其它插件来说等于停用
    if (change === "enabled") this.publish(uid, "core.plugin.enabled", { plugin: id });
    else if (change === "disabled" || change === "revoked") this.publish(uid, "core.plugin.disabled", { plugin: id });
  }

  /** 清掉这个账号在插件里的数据 (停用并清除)。 */
  async purge(uid: string, id: string): Promise<number> {
    const def = this.defs[id];
    if (!def?.purge) return 0;
    return def.purge(this.get(id), uid, this.ctx(id));
  }

  /** 账号删了 (#200): 插件有 forget 用 forget (连表删), 没有就按 purge 清。 */
  async forget(uid: string, id: string): Promise<number> {
    const def = this.defs[id];
    const fn = def?.forget ?? def?.purge;
    return fn ? fn(this.get(id), uid, this.ctx(id)) : 0;
  }

  /** 这个账号上某服务的实现 (内核按启用与改选裁决提供者)。 */
  service<T>(uid: string, name: string): T | undefined {
    if (!name.startsWith(SERVICE_PREFIX)) return undefined;
    const id = this.provider(uid, name);
    const make = id ? this.defs[id]?.provides?.[name] : undefined;
    return make ? (make(this.get(id!), uid) as T) : undefined;
  }

  /**
   * 这个账号上某服务的提供者, 与 unmet 同一套判断: 只认这个账号启用了的提供者;
   * 多个时按 账号改选 > 管理员默认 > 唯一一个; range 给了就只认版本满足的。
   */
  provider(uid: string, name: string, range?: string): string | undefined {
    const k = this.core().kernel;
    const cands = k.providers(name).filter((p) => this.live(uid, p.plugin) && (!range || satisfies(p.version, range))).map((p) => p.plugin);
    const mine = k.choicesFor(uid)[name];
    if (mine && cands.includes(mine)) return mine;
    return cands.find((p) => k.get(p)?.meta.defaults?.includes(name)) ?? (cands.length === 1 ? cands[0] : undefined);
  }

  /** 插件清单声明了要这个服务 (requires 或 optional, 版本满足), 且这个账号上有提供者。 */
  grants(uid: string, plugin: string, name: string): boolean {
    const m = this.core().kernel.get(plugin)?.manifest;
    const range = m?.requires?.[name] ?? m?.optional?.[name];
    if (range !== undefined) return !!this.provider(uid, name, range);
    // 旧清单用 deps 写插件依赖: 依赖了这个服务的某个提供者也算
    const p = this.provider(uid, name);
    return !!p && !!m?.deps?.some((d) => d.id === p);
  }

  private live(uid: string, plugin: string): boolean {
    return this.core().kernel.isEnabled(uid, plugin);
  }

  private provided(uid: string, name: string, range: string, skip: string): boolean {
    return this.core().kernel.providers(name).some((p) => p.plugin !== skip && satisfies(p.version, range) && this.live(uid, p.plugin));
  }

  /** 这个账号启用 id 时, requires 里还没人提供的服务; 不连带启用, 由调用方报给用户。 */
  unmet(uid: string, id: string): string[] {
    const req = this.core().kernel.get(id)?.manifest.requires ?? {};
    return Object.entries(req).filter(([s, range]) => !this.provided(uid, s, range, id)).map(([s, range]) => `${s}@${range}`);
  }

  /** 这个账号停用 id 后, requires 会断的这个账号已启用的插件; 不连带停用。 */
  dependents(uid: string, id: string): string[] {
    const k = this.core().kernel;
    const mine = Object.keys(k.get(id)?.manifest.provides ?? {});
    if (!mine.length) return [];
    return k.enabledOf(uid).filter((q) => q !== id && Object.entries(k.get(q)?.manifest.requires ?? {}).some(([s, range]) => mine.includes(s) && !this.provided(uid, s, range, id)));
  }

  /** 把各插件的事件处理函数挂进内核总线; 只挂清单 listens 里声明了的 (内核会拒绝其余)。 */
  bind(): void {
    if (this.bound) return;
    this.bound = true;
    const k = this.core().kernel;
    for (const [id, d] of Object.entries(this.defs)) {
      for (const [ev, fn] of Object.entries(d.listens ?? {})) k.on(id, ev, (uid, payload, from) => guard(`插件 ${id} 处理 ${ev} 失败:`, () => fn(this.get(id), uid, payload, from)), !!d.manifest?.listens?.includes(ev));
    }
  }

  /** 内核事件 (core.*) 发给声明了 listens 的插件。 */
  publish(uid: string, event: CoreEvent, payload: unknown): number {
    this.bind();
    return this.core().kernel.publish(uid, event, payload);
  }

  /** 插件自己的事件 (清单 emits 里的), 由插件代码经 ctx.core().l2a.emit 发。 */
  emit(from: string, uid: string, event: string, payload: unknown): number {
    this.bind();
    return this.core().kernel.emit(uid, from, event, payload);
  }

  /** pipeline 扩展点: 按内核排好的顺序跑, 只保留清单 writes 里的字段改动; 返回 null 表示丢弃。 */
  pipe<T extends Record<string, unknown>>(point: Pipe, uid: string, value: T): T | null {
    let cur: T = value;
    for (const e of this.core().kernel.contributions(uid, point as ExtPoint)) {
      const fn = this.defs[e.plugin]?.pipes?.[e.c.id];
      if (!fn) continue;
      let out: Record<string, unknown> | null | undefined;
      try {
        // 深拷贝: 插件原地改嵌套对象也影响不到原值, 只有返回值里声明过的字段才算数
        out = fn(this.get(e.plugin), structuredClone(cur), uid);
      } catch (err) {
        console.error(`插件 ${e.plugin} 的 ${point} 处理失败, 跳过:`, err);
        continue;
      }
      if (out === null) return null;
      if (!out || typeof out !== "object") continue;
      const next: Record<string, unknown> = { ...cur };
      for (const f of e.c.writes ?? []) {
        if (!Object.hasOwn(out, f)) continue;
        if (!sameShape(cur[f], out[f])) {
          console.error(`插件 ${e.plugin} 的 ${point} 把 ${f} 改成了不同的类型, 丢弃这处改动`);
          continue;
        }
        next[f] = out[f];
      }
      cur = next as T;
    }
    return cur;
  }

  hasTransport(uid: string): boolean {
    return this.core().kernel.contributions(uid, "core.push.transport").some((e) => !!this.defs[e.plugin]?.transports?.[e.c.id]);
  }

  /** core.push.transport: 有插件被选为提供者就交给它, 返回 null 表示用内置通道。 */
  async transport(uid: string, job: PushJob): Promise<boolean | null> {
    const [e] = this.core().kernel.contributions(uid, "core.push.transport");
    const fn = e ? this.defs[e.plugin]?.transports?.[e.c.id] : undefined;
    if (!e || !fn) return null;
    try {
      return await fn(this.get(e.plugin), job);
    } catch (err) {
      console.error(`插件 ${e.plugin} 推送失败, 改用内置通道:`, err);
      return null;
    }
  }
}
