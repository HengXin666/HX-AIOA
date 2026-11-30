import type { HookAdapter, PluginChange } from "@hx-aioa/protocol";
import type { Core, Route } from "../../core";
import type { Env } from "../../env";
import type { Timers } from "../../timers";

/**
 * 路由门控 (#200 起插件一律按账号独享): 默认看调用者所属账号 (key 归建它的账号) 有没有启用这个插件;
 * none 表示插件自己判 (比如兼容旧接口时)。
 */
export type RouteGate = "account" | "none";
export type PluginRoute = Route & { gate?: RouteGate };

/** 插件拿到的运行环境: 出网只能走 fetch (按清单 net: 放行), 表名用 table() 加前缀。 */
export type PluginContext = {
  readonly id: string;
  readonly env: Env;
  readonly sql: SqlStorage;
  readonly storage: DurableObjectStorage;
  readonly core: () => Core;
  readonly fetch: typeof fetch;
  readonly table: (name: string) => string;
  /** Hub 共用闹钟: 名字要写进 def.timer.names (或以 "名字:" 开头), 到点由宿主分派回 timer.fire。 */
  readonly timers: Timers;
  /** 这个账号在本插件 settings 扩展点上的取值 (已合并清单默认值)。 */
  readonly settings: (uid: string) => Record<string, unknown>;
  /** 用别的插件提供的服务: 只能拿到自己清单 requires / optional 里声明过的; 不要绕过它去 core().l2a.get 别的插件。 */
  readonly service: <T>(uid: string, name: string) => T | undefined;
};

export type Job<S> = (svc: S, ctx: PluginContext) => Promise<unknown> | unknown;
// 可以是 async: 宿主统一接住同步异常与异步拒绝
export type HookHandler<S> = (svc: S, body: unknown, headers: Headers, ctx: PluginContext) => void | Promise<void>;
export type Listener<S> = (svc: S, uid: string, payload: unknown, from: string) => void | Promise<void>;
/** pipeline 扩展点的处理函数: 只能改清单 writes 里声明的字段, 其余改动会被丢弃。 */
export type PipeFn<S> = (svc: S, value: Record<string, unknown>, uid: string) => Record<string, unknown> | null | undefined;
/** core.push.transport 的实现: 返回是否送达。 */
export type TransportFn<S> = (svc: S, job: PushJob) => Promise<boolean>;
export type PushJob = { title: string; body: string; count: number; urgent: boolean; seq: number };

/** 插件自己的 pdata 集合在通用接口 (/pdata) 上的附加规则; 不给就是只按集合声明校验。 */
export type PDataHooks = {
  /** 行所在的群: 给了就按群限制 (群 Agent 的 key 只碰白名单里的群, 子号只碰自己看得到的群)。 */
  channelOf?: (body: unknown) => string | undefined;
  /** 集合声明之外的取值校验。 */
  check?: (id: string, body: unknown) => string | null;
  /** 写入前规范化 (服务端维护的字段), 返回最终写入的内容; 不合法就抛 ApiFail。 */
  fix?: (prev: unknown, body: unknown, id: string) => unknown;
  /** 主人账号的数据改了 (channels 为涉及的群), 例如通知旧客户端。 */
  touched?: (core: Core, channels: string[]) => void;
};

export type ServerPluginDef<S = unknown> = {
  id: string;
  /** 随部署打包的清单 (plugin.json): 出网权限取它与白名单快照的并集, 单测用它核对声明。 */
  manifest?: { permissions?: string[]; provides?: Record<string, string>; listens?: string[]; contributes?: Record<string, { id: string }[]> };
  /** 第一次用到才建 (建表, 读配置); 没启用的插件唤醒时零开销。 */
  create: (ctx: PluginContext) => S;
  routes?: (ctx: PluginContext) => PluginRoute[];
  cron?: { halfHourly?: Job<S>; daily?: Job<S> };
  /** webhook: owns 为真时, 插件没启用就整个 adapter 404 (不入库)。 */
  hooks?: Partial<Record<HookAdapter, { owns?: boolean; on: HookHandler<S> }>>;
  /** 清单 provides 里每个服务的实现; 内核按账号选出提供者后调用, uid 是用服务的账号 (实现只碰这个账号的数据)。 */
  provides?: Record<string, (svc: S, uid: string) => unknown>;
  /** 清单 listens 里每个事件的处理函数。 */
  listens?: Record<string, Listener<S>>;
  /** 清单 contributes 里 pipeline 贡献 id -> 处理函数。 */
  pipes?: Record<string, PipeFn<S>>;
  /** 清单 contributes["core.push.transport"] 贡献 id -> 实现。 */
  transports?: Record<string, TransportFn<S>>;
  /** Hub 每次唤醒后跑一次 (会创建服务): 只给要在启动时排程的插件用, 比如重排到点提醒。 */
  boot?: (svc: S, ctx: PluginContext) => void;
  /** 自己的 pdata 集合在通用接口上的附加规则。 */
  pdata?: PDataHooks;
  /** 自己排的闹钟到点: names 里的名字或 "名字:" 开头的都归它。 */
  timer?: { names: string[]; fire: (svc: S, name: string, ctx: PluginContext) => Promise<void> | void };
  /** 自己的白名单或启用状态变了 (放行, 换版本, 撤销, 启用, 停用) 后调用; 生命周期钩子, 不经事件总线。 */
  changed?: (svc: S, uid: string, change: PluginChange, ctx: PluginContext) => void | Promise<void>;
  /** 某个账号停用且带 ?purge=1 时清掉这个账号的数据, 返回删掉的行数。 */
  purge?: (svc: S, uid: string, ctx: PluginContext) => number | Promise<number>;
  /** 账号删了 (#200): 清掉这个账号的全部数据 (连它自己的表); 不写就按 purge 清。 */
  forget?: (svc: S, uid: string, ctx: PluginContext) => number | Promise<number>;
};

/** 写服务端插件只用这一个入口; 只做类型收窄, 运行时原样返回。 */
export function defineServerPlugin<S>(def: ServerPluginDef<S>): ServerPluginDef<S> {
  return def;
}

export type ServiceOf<D> = D extends ServerPluginDef<infer S> ? S : never;
