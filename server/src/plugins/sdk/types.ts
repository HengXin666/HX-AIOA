import type { SenseSpec, HookAdapter, PluginBudget, PluginChange, PluginView, ShareAccess, ShareResource, ShareRole, ShareState, SlotId, ViewFetched, ViewReply, ViewScalar } from "@hx-aioa/protocol";
import { ApiFail } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../../constants";
import type { Core, Principal, ReqCtx, Route } from "../../core";
import type { GrantAdvices, GrantPoint } from "../../ctx/grant-points";
import type { AspectMeta } from "../../aop/types";
import type { Env } from "../../env";
import type { Timers } from "../../timers";
import type { PDataAt } from "../pdata";
import type { PluginNotice } from "./notify";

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
  /**
   * 共享 (#204): uid 对所有者 owner (不给就是 uid 自己) 的某个资源的访问权, 只查内存; 插件读写所有者那份数据前必须先问它。
   * 没有 invite / notify: 邀请只能由用户在内核共享面板里发。
   */
  readonly access: (uid: string, type: string, rid: string, owner?: string) => ShareAccess | null;
  /** 共享给 uid 且已接受的这类资源。 */
  readonly shared: (uid: string, type: string) => { owner: string; rid: string; role: ShareRole }[];
  /** 某资源的成员 (含待接受)。 */
  readonly members: (owner: string, type: string, rid: string) => { uid: string; role: ShareRole; state: ShareState }[];
  /** 资源被插件删了: 内核清掉它的全部授权 (唯一的写接口, 只能删)。返回删掉的条数。 */
  readonly dropResource: (owner: string, type: string, rid: string) => number;
  /**
   * 往 uid 的本插件通知群发一条消息 (主人是插件群, 子号是自己的 self: 群), 推送走宿主。
   * 跳转目标 open (protocol/src/v1/nav.ts 的 NavTarget): 点消息的 "打开" 或点推送时去哪。
   * 消息写 data.open 与 data.url = navHref(open); Web Push 带 open 与 url, 小米推送 payload 带 open。
   * `{ to: "plugin", plugin: ctx.id, path: [...] }` 只能指向本插件 (宿主校验, 否则抛错); 客户端打开插件界面后把 path 交给插件界面
   * (Web: `onNavPath(插件 id, (path) => ...)`, 见 client/web/src/core/nav.ts)。
   */
  readonly notify: (uid: string, n: PluginNotice) => Promise<void>;
  /** 撤掉 notify 时给过 key 的那条 (#223): 消息删掉, 系统通知与本机提醒一并撤; 没有返回 false。 */
  readonly unnotify: (uid: string, key: string) => Promise<boolean>;
  /**
   * 手机感知 (#223): 告诉 uid 的安卓端盯哪些地点 (围栏), 进出时读一次定位 (与气压) 调本插件界面动作 spec.call 上报 (args 是 SenseArgs);
   * null 撤掉。要在清单 permissions 声明 device.location, 用户还要在手机上单独允许。
   */
  readonly sense: (uid: string, spec: SenseSpec | null) => Promise<void>;
};

/** 声明了清单 shares 的插件给内核共享面板的实现: 列出所有者的资源, 资源标题 (资源没了返回 null, 内核不再列它)。 */
export type ShareDef<S> = {
  list: (svc: S, owner: string, type: string) => ShareResource[];
  title: (svc: S, owner: string, type: string, rid: string) => string | null;
};

/** 通用动作的实现: uid 是调用者所属账号, req 给到调用者身份 (只读判定, 群范围), 只碰 uid 能碰的数据。 */
export type ActionFn<S> = (svc: S, uid: string, args: Record<string, unknown>, req: ReqCtx, ctx: PluginContext) => unknown;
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
  /** 行所在的群: 给了就按群限制 (云 Agent 的 key 只碰白名单里的群, 子号只碰自己看得到的群)。 */
  channelOf?: (body: unknown) => string | undefined;
  /** 集合声明之外的取值校验。 */
  check?: (id: string, body: unknown) => string | null;
  /** 写入前规范化 (服务端维护的字段), 返回最终写入的内容; 不合法就抛 ApiFail。at 是写入的账号, 供整群约束查同集合。 */
  fix?: (prev: unknown, body: unknown, id: string, at: { core: Core; acct: string; who?: Principal }) => unknown;
  /** 主人账号的数据改了 (channels 为涉及的群), 例如通知旧客户端。 */
  touched?: (core: Core, channels: string[]) => void;
  /**
   * 共享 (#204): 行属于哪个可共享资源; 给了才允许成员带 ?owner= 读写所有者那份, 内核按 access 判 (读要 read, 写要 write, 新旧两份都要在共享里)。
   * 不属于任何资源返回 null (成员碰不到)。
   */
  shareOf?: (body: unknown) => { type: string; rid: string } | null;
  /** 成员写所有者那份时的附加规则 (如待办: 不能改到所有者别的群); 返回错误文字, 没问题返回 null。 */
  shareWrite?: (core: Core, owner: string, prev: unknown, next: unknown) => string | null;
  /** 行的到点时刻 (如待办提醒): 内核写入时记进 pdata_at, 插件用 core.pdata.due 按时刻取, 不扫整表。 */
  at?: PDataAt;
  /** 数据存哪 (#1438): "d1" 存插件自己的 D1 (TEMP_MAIL_DB), Hub 内存做热副本, 不写 Hub 库; 不给或没绑 D1 存 Hub SQLite。 */
  store?: "d1";
};

/** 插件界面 (#209): 渲染与动作都只碰 uid 这个账号自己的数据; act 不回 view 时宿主重取 render。出错抛 ApiFail, 客户端原样提示。 */
export type ViewArgs = Record<string, ViewScalar>;
/** 界面挂在哪 (#214): 插槽与宿主给的上下文 (只有插槽登记过的键, 如 app.page 的 path, host.detail 的 host); 不经插槽取时没有。 */
export type ViewAt = { slot: SlotId; ctx: Record<string, string> };
/** 发请求的客户端 (#1097): net 为真表示它会按界面的 fetch 用用户自己的网络去取, 插件就不必自己出网; base 是请求打到的服务端地址 (拼给外部用的链接, #1362); patch 为真表示它认得回包的 patch (#2283), 否则宿主回整份界面。 */
export type ViewClient = { net: boolean; base?: string; patch?: boolean };
type ViewAct<S> = (svc: S, uid: string, call: string, args: ViewArgs, ctx: PluginContext, at?: ViewAt, client?: ViewClient) => ViewReply | void | Promise<ViewReply | void>;
/** 按钮能发的动作名: 写全名, 或以 * 结尾认一族前缀 (如 "ep.*" 认 "ep.mark")。 */
export type ViewCall = string;
/** calls 列出 act 接的全部动作 (#2272): 没列的宿主直接 400, 不再静默重画; 不写 act 的界面不收任何动作。 */
type ViewActs<S> = { act: ViewAct<S>; calls: readonly ViewCall[] } | { act?: undefined; calls?: undefined };
export type ViewDef<S> = ViewActs<S> & {
  render: (svc: S, uid: string, ctx: PluginContext, at?: ViewAt, client?: ViewClient) => PluginView | Promise<PluginView>;
  /** 客户端按 fetch 取回的回包 (#1097): 插件自己核 key 与解析入库; 不回 view 时宿主重画。 */
  fetched?: (svc: S, uid: string, got: ViewFetched, ctx: PluginContext, client?: ViewClient) => ViewReply | void | Promise<ViewReply | void>;
};

/** 动作名是否在 calls 里: 全名相等, 或命中 "前缀*" (单独一个 * 不算, 不许全收)。 */
export const viewCallDeclared = (calls: readonly ViewCall[] | undefined, call: string): boolean =>
  !!calls?.some((c) => (c.length > 1 && c.endsWith("*") ? call.startsWith(c.slice(0, -1)) : c === call));

/** 宿主接动作前的门: 没写 act 或动作不在 calls 里就 400, 中文原因原样给客户端。 */
export function actOf<S>(def: ViewDef<S>, call: string): ViewAct<S> {
  if (!def.act || !viewCallDeclared(def.calls, call)) throw new ApiFail(400, CODE_BAD_REQUEST, `这个按钮的动作没有实现: ${call}`);
  return def.act;
}

export type ServerPluginDef<S = unknown> = {
  id: string;
  /** 随部署打包的清单 (plugin.json): 出网权限取它与白名单快照的并集, 单测用它核对声明; budget.viewPoll 白名单清单没写时用它 (#1189)。 */
  manifest?: { permissions?: string[]; provides?: Record<string, string>; listens?: string[]; contributes?: Record<string, { id: string }[]>; budget?: PluginBudget };
  /** 第一次用到才建 (建表, 读配置); 没启用的插件唤醒时零开销。 */
  create: (ctx: PluginContext) => S;
  /** 表结构 (#1751): Hub 唤醒的 init 里调, 建表, 建索引, 补列在这里第一次执行, 请求与插件入口里不再有; 要服务实例时调 svc() 取。 */
  schema?: (ctx: PluginContext, svc: () => S) => void;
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
  /** 清单 shares 声明的资源类型的实现 (#204); 没写就不能共享。 */
  shares?: ShareDef<S>;
  /** 清单 contributes.actions 里不写 call 的动作 (#1170), 键是去掉插件前缀的短名; 返回 JSON 结果, 出错抛 ApiFail。 */
  actions?: Record<string, ActionFn<S>>;
  /** 清单 contributes.views 里每个界面的实现 (#209)。 */
  views?: Record<string, ViewDef<S>>;
  /** 自己排的闹钟到点: names 里的名字或 "名字:" 开头的都归它。 */
  /** soft (#1367): 只记内存的名字, 不写定时表; 实例回收后闹钟到点会探一次, 插件按自己的源头推导到期任务。 */
  timer?: { names: string[]; soft?: string[]; fire: (svc: S, name: string, ctx: PluginContext) => Promise<void> | void };
  /** 自己的白名单或启用状态变了 (放行, 换版本, 撤销, 启用, 停用) 后调用; 生命周期钩子, 不经事件总线。 */
  changed?: (svc: S, uid: string, change: PluginChange, ctx: PluginContext) => void | Promise<void>;
  /** 某个账号停用且带 ?purge=1 时清掉这个账号的数据, 返回删掉的行数。 */
  purge?: (svc: S, uid: string, ctx: PluginContext) => number | Promise<number>;
  /** 切面 (#612 P7, #1168): 登记表里各切点上包在内核外面的一层, 经 aop.run 组链, 形状同 docs/design/aop.md 第 3.2 节。 */
  aspects?: GrantAdvices<S>;
  /** 切面的清单声明 (#1168, docs/design/aop.md 第 3.2 节): 没写的按 around 且可改全部非 ctx 字段, 出错照旧往外抛。 */
  aspectMeta?: { [P in GrantPoint]?: AspectMeta };
  /** 账号删了 (#200): 清掉这个账号的全部数据 (连它自己的表); 不写就按 purge 清。 */
  forget?: (svc: S, uid: string, ctx: PluginContext) => number | Promise<number>;
};

/** 写服务端插件只用这一个入口; 只做类型收窄, 运行时原样返回。 */
export function defineServerPlugin<S>(def: ServerPluginDef<S>): ServerPluginDef<S> {
  return def;
}

export type ServiceOf<D> = D extends ServerPluginDef<infer S> ? S : never;
