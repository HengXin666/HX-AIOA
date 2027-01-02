import type { ClientDecl, ClientKind } from "./client-caps";
import { isRange } from "./semver";
import { TENANCY_FIELD, tenancyError, type PluginTenancy } from "./plugin-tenancy";
import { validateSpace, type Panel } from "./space";
import { SHARES_FIELD, sharesError, type ShareDecl, type ShareRun } from "./plugin-share";
import { ITEM_TYPES } from "./constants";
import { ITEM_PLUGIN_VIEW, MIN_VIEW_POLL_S, VIEWS_POINT } from "./plugin-view";
import { MOUNTS_POINT, mountsError, type SlotId } from "./ui-slots";
import { isUiIcon } from "./ui-kit";
import { PERM_LOCATION } from "./sense";
import { THEME_LOCKED, THEME_TOKENS, isThemePalette } from "./theme";
import { ACTIONS_POINT, actionError, type ActionCall, type ActionInput } from "./plugin-actions";
import { MAX_THEMES, PLUGIN_KIND_THEME, THEME_FILE_RE, THEMES_POINT } from "./plugin-theme";
import { PLUGIN_FRONTENDS_POINT, frontendDeclError } from "./plugin-frontend";

// 清单 v2 (定稿见 docs/design/plugin-arch.md): 只在 v1 字段上加, 不写 api 的旧清单按 "1" 理解
export const PLUGIN_API_LEGACY = "1";
export const PLUGIN_API = "2";
export const PLUGIN_APIS = [PLUGIN_API_LEGACY, PLUGIN_API] as const;
// Agent 定时拉取的最小间隔 (秒); 0 表示用长连, 不拉
export const MIN_AGENT_POLL_S = 60;
// Agent 每轮至少: 建长连或拉消息 1 次, 发结果 1 次, 读写数据 1 次
export const AGENT_ROUND_REQUESTS = 3;
export const SERVICE_PREFIX = "service:";
// 白名单全部插件估算的每天请求上限: 免费额度 10 万的一半
export const PLUGIN_DAILY_BUDGET = 50_000;
export const DAY_S = 86_400;
// 官方插件声明界面定时重取 (budget.viewPoll) 不得快于这么多秒; 估算按每天界面可见 VIEW_POLL_VISIBLE_S 秒算 (#1189)
export const OFFICIAL_MIN_VIEW_POLL_S = 60;
export const VIEW_POLL_VISIBLE_S = 3_600;
const MAX_POLL_WHY = 200;
const MAX_LIST = 64;

// 旧 id: 小写字母数字和 -; 新 id: <GitHub 登录名>.<名字>
const LEGACY_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const NS_ID = /^[a-z0-9](?:[a-z0-9-]{0,38})\.[a-z0-9][a-z0-9-]{0,31}$/;
export const isPluginId = (v: unknown): v is string => typeof v === "string" && (LEGACY_ID.test(v) || NS_ID.test(v));
/** 带命名空间的新 id (<GitHub 登录名>.<名字>); 开发插件只能用这种。 */
export const isNsPluginId = (v: unknown): v is string => typeof v === "string" && NS_ID.test(v);
export const pluginNamespace = (id: string): string | null => (id.includes(".") ? id.split(".")[0]! : null);

export type Cardinality = "single" | "multiple" | "layered" | "pipeline";
// 宿主扩展点目录: 基数决定冲突规则; scoped 表示 id 只在插件内唯一 (如数据集合)
// run: 谁执行 (client 由各端渲染, server 由服务端插件代码执行, data 是数据声明); fields: pipeline 能写的字段
export const EXT_POINTS = {
  commands: { card: "multiple", run: "client" },
  widgets: { card: "multiple", run: "client" },
  settings: { card: "layered", run: "data" },
  collections: { card: "multiple", run: "data", scoped: true },
  "push.route": { card: "pipeline", run: "server", fields: ["action", "channels", "reason"] },
  "message.beforeSend": { card: "pipeline", run: "server", fields: ["data", "priority", "subject", "groupKey", "dedupeKey", "actions", "ttl"] },
  // 旧主题扩展点 (#499): 保留一个版本, 新主题写 themes; 清单校验提示改写 (manifest-check.ts)
  "core.theme.base": { card: "single", run: "client" },
  // 主题插件 (hxTheme 1, plugin-theme.ts): 每项指向插件目录 themes/<主题 id>.json, 多个插件各给一批, 用户在外观里挑, 不互斥, 不要 core.replace
  themes: { card: "multiple", run: "client" },
  "core.chat.renderer": { card: "single", run: "client" },
  "core.push.transport": { card: "single", run: "server" },
  // 插件界面入口 (#209): 服务端插件代码拼出界面, 两端通用渲染; 工作台组件 plugin_view 指向这里的 id
  views: { card: "multiple", run: "server" },
  // 插槽挂载 (#214): 把 views 里的界面挂到宿主登记的插槽 (ui-slots.ts), 外框由宿主画
  mounts: { card: "multiple", run: "server" },
  // 通用动作 (#1170): Agent 经内核一个口调, 映射到插件自己的路由或服务端插件代码 (plugin-actions.ts)
  actions: { card: "multiple", run: "server" },
  // 插件自带前端 (#2624, plugin-frontend.ts): 整页插槽里的沙箱 iframe, 要权限 ui.webview 与一个 views 里的 fallback
  frontends: { card: "multiple", run: "client" },
} as const satisfies Record<string, { card: Cardinality; run: "client" | "server" | "data"; scoped?: boolean; fields?: readonly string[] }>;
export type ExtPoint = keyof typeof EXT_POINTS;
export const isExtPoint = (v: string): v is ExtPoint => Object.hasOwn(EXT_POINTS, v);
export const cardOf = (p: ExtPoint): Cardinality => EXT_POINTS[p].card;
/** 由服务端插件代码执行的扩展点: 只有 "server": true 的插件能贡献。 */
export const isServerPoint = (p: ExtPoint): boolean => EXT_POINTS[p].run === "server";
/** pipeline 扩展点允许写的字段; 运行时只收这些字段里清单 writes 声明了的改动。 */
export const pipeFields = (p: ExtPoint): readonly string[] => (EXT_POINTS[p] as { fields?: readonly string[] }).fields ?? [];

// 内核发的事件: 插件在 listens 里声明即可收到, 不能自己 emit (emits 必须以插件 id 开头)
export const CORE_FROM = "core";
export const CORE_EVENTS = ["core.message", "core.plugin.enabled", "core.plugin.disabled", "core.pdata.changed", "core.chat.deleted", "core.chat.cleared", "core.share.changed"] as const;
export type CoreEvent = (typeof CORE_EVENTS)[number];
export const isCoreEvent = (v: string): v is CoreEvent => (CORE_EVENTS as readonly string[]).includes(v);

export const FIELD_TYPES = ["string", "number", "boolean", "object", "array"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export type Contribution = {
  id: string;
  title?: string;
  // single: 显式替换的提供者 id; 需要 core.replace 权限
  replaces?: string;
  // pipeline: 顺序与读写字段
  before?: string[];
  after?: string[];
  reads?: string[];
  writes?: string[];
  // settings
  type?: FieldType;
  default?: unknown;
  // collections
  fields?: Record<string, FieldType>;
  index?: string[];
  // widgets: 工作台组件 schema 文件 (插件目录里的相对路径)
  schema?: string;
  // themes: 主题文件 (themes/<主题 id>.json), id 写 <插件 id>.<主题 id>
  file?: string;
  // core.theme.base: 亮色 / 暗色下覆盖的颜色令牌 (契约 1.1, THEME_TOKENS 里的名字 -> #RRGGBB 或 #RRGGBBAA), 没写的沿用默认主题
  light?: Record<string, string>;
  dark?: Record<string, string>;
  // 只在这些端渲染 (#156), 不写跟插件的 clients
  clients?: ClientKind[];
  // commands: 图标 (lucide 名) 与点了做什么 (三选一; 不写 run 的是客户端手写的命令, 通用入口不列)
  // widgets: 一块工作台面板, 有账号启用后服务端落成插件自己的空间 widgets:<插件 id>, 只列给启用了的账号 (#200; 插件界面只进插件空间, 不进总览)
  icon?: string;
  run?: CommandRun;
  // commands: 同时放进安卓桌面长按 App 图标的快捷方式 (#223), 点了直接执行这条命令
  shortcut?: boolean;
  panel?: Panel;
  // views: 这个界面取代的旧工作台组件类型 (存量空间里的这种组件按它显示)
  legacy?: string;
  // mounts: 挂到哪个插槽, 挂哪个界面, 外框摘要与排序
  slot?: SlotId;
  view?: string;
  // mounts: 宿主原生页 (host-pages.ts HOST_PAGES), 与 view 二选一
  host?: string;
  // frontends: 不支持自带前端的端画的 views 界面 (plugin-frontend.ts FrontendDecl; 网页入口写在 entry, 见下)
  fallback?: string;
  summary?: string;
  order?: number;
  // mounts: overview.card 默认勾上 (ui-slots.ts MountDecl.pin)
  pin?: boolean;
  // mounts: app.page 只作别处的子页, 插件栏不列入口 (ui-slots.ts MountDecl.entry)
  // frontends: 网页入口, 插件目录里 web/ 下的 .html (与 mounts 同名字段, 按扩展点区分类型)
  entry?: boolean | string;
  // core.chat.renderer: 消息列表的呈现方式, 没写的沿用默认
  density?: ChatDensity;
  bubble?: ChatBubble;
  avatar?: boolean;
  time?: ChatTime;
  // actions: 一句话说明用 summary; 入参, 是否写, 映射的路由 (不写由服务端插件代码实现)
  input?: ActionInput;
  write?: boolean;
  call?: ActionCall;
  // actions: 外部接入 key (只绑一个群的扩展密钥, MCP 用) 也能用; 不写的只给主人, 子号与云 Agent
  ext?: boolean;
};

// api: 经服务端代理 POST /plugin-command/{插件}/{命令} 执行, 只能落在这个插件自己的接口上 (服务端插件的路由, 或它自己的 pdata);
// open: 打开 https 链接; send: 往插件群发一句话 (交给插件 Agent); share: 客户端打开内核共享面板 (#204), 值是清单 shares 里的 type
export type CommandRun = { api: string } | { open: string } | { send: string } | ShareRun;
export const CHAT_DENSITY = ["compact", "cozy"] as const;
export const CHAT_BUBBLE = ["flat", "filled"] as const;
export const CHAT_TIME = ["relative", "absolute"] as const;
export type ChatDensity = (typeof CHAT_DENSITY)[number];
export type ChatBubble = (typeof CHAT_BUBBLE)[number];
export type ChatTime = (typeof CHAT_TIME)[number];
const API_PATH_RE = /^\/api\/v1\/[\w./:-]{1,200}$/;
const MAX_SEND = 500;

function commandRun(v: unknown): string | null {
  if (!isObj(v)) return "run 要写成 {api} / {open} / {send} / {share} 之一";
  if (Object.keys(v).length !== 1) return RUN_ONE_OF;
  if (typeof v.api === "string") return API_PATH_RE.test(v.api) && !v.api.includes("..") ? null : "run.api 只能是本服务端 /api/v1/ 下的路径";
  if (typeof v.open === "string") return /^https:\/\/[^\s]{1,500}$/.test(v.open) ? null : "run.open 只能是 https 链接";
  if (typeof v.send === "string") return v.send.trim() && v.send.length <= MAX_SEND ? null : `run.send 是 1 到 ${MAX_SEND} 字的一句话`;
  if (typeof v.share === "string") return /^[a-z][a-z0-9_-]{0,31}$/.test(v.share) ? null : "run.share 是清单 shares 里的 type";
  return RUN_ONE_OF;
}
const RUN_ONE_OF = "run 只能写 api, open, send, share 其中一个";

const oneOf = (v: unknown, list: readonly string[]) => v === undefined || list.includes(v as string);

export const THEME_POINT = "core.theme.base";

export const PERM_DATA_OWN = "data:own";
export const PERM_PUSH = "push:send";
export const PERM_WEBVIEW = "ui.webview";
export const PERM_REPLACE = "core.replace";
export const PERM_READ_PREFIX = "data:read:";
const PERM_NET_PREFIX = "net:";
const FIXED_PERMS = [PERM_DATA_OWN, PERM_PUSH, PERM_WEBVIEW, PERM_REPLACE, PERM_LOCATION];
export const isPermission = (p: unknown): p is string =>
  typeof p === "string" &&
  (FIXED_PERMS.includes(p) || (p.startsWith(PERM_READ_PREFIX) && /^[\w.-]+\.[\w-]+$/.test(p.slice(PERM_READ_PREFIX.length))) || (p.startsWith(PERM_NET_PREFIX) && /^[a-z0-9.*-]+$/.test(p.slice(PERM_NET_PREFIX.length))));
/** 高危权限: 放行与启用时单独确认; 读别的插件的数据也算。 */
export const isRisky = (p: string) => p === PERM_WEBVIEW || p === PERM_LOCATION || p === PERM_REPLACE || p.startsWith(PERM_NET_PREFIX) || p.startsWith(PERM_READ_PREFIX);
/** 只给带服务端代码 (L2a) 的插件的权限 (手机感知经 ctx.sense, 也要服务端代码)。 */
export const isServerPerm = (p: string) => p.startsWith(PERM_NET_PREFIX) || p === PERM_LOCATION;

/** viewPoll (#1189): 界面要定时重取才声明, 不声明时宿主丢掉界面的 refresh.everySec; why 写为什么推送做不到。 */
export type PluginViewPoll = { everySec: number; why: string };
export type PluginBudget = { cron?: string; agentPoll?: number; requestsPerDay?: number; viewPoll?: PluginViewPoll };

export type PluginExtras = {
  api?: (typeof PLUGIN_APIS)[number];
  // aioa: 服务端协议大版本; android / web: 客户端构建号范围 (#156, 见 plugin-clients.ts)
  engines?: { aioa: string } & Partial<Record<ClientKind, string>>;
  // 支持的端, 不写按 ["android"]; 开发验证时用的客户端构建号, 只展示与排查
  clients?: ClientDecl[];
  builtWith?: Partial<Record<ClientKind, number>>;
  requires?: Record<string, string>;
  optional?: Record<string, string>;
  provides?: Record<string, string>;
  conflicts?: Record<string, string>;
  contributes?: Partial<Record<ExtPoint, Contribution[]>>;
  emits?: string[];
  listens?: string[];
  permissions?: string[];
  budget?: PluginBudget;
  // 带服务端代码 (L2a): 代码随部署发布, 白名单只能放行这次部署里有的
  server?: boolean;
  // 谁能用, 数据归谁 (#198, 见 plugin-tenancy.ts)
  tenancy?: PluginTenancy;
  // 可共享的资源类型 (#204, 见 plugin-share.ts)
  shares?: ShareDecl[];
  // 纯主题插件: 只贡献 themes, 不带服务端代码与 Agent (plugin-theme.ts)
  kind?: typeof PLUGIN_KIND_THEME;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strList = (v: unknown, re: RegExp) => Array.isArray(v) && v.length <= MAX_LIST && v.every((x) => typeof x === "string" && re.test(x));
const SERVICE_RE = new RegExp(`^${SERVICE_PREFIX}[a-z][\\w.-]{0,63}$`);
const EVENT_RE = /^[\w.-]+\.[\w.-]+$/;
const SHORT_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const CRON_FIELD = /^(\*|\*\/\d+|\d+(-\d+)?(,\d+(-\d+)?)*)$/;
// 分 0-59, 时 0-23, 日 1-31, 月 1-12, 周 0-7; 区间必须从小到大
const CRON_MAX = [59, 23, 31, 12, 7];
function cronField(f: string, max: number): boolean {
  if (!CRON_FIELD.test(f)) return false;
  if (f === "*") return true;
  if (f.startsWith("*/")) return Number(f.slice(2)) >= 1;
  return f.split(",").every((part) => {
    const [a, b] = part.split("-").map(Number);
    return a! <= max && (b === undefined || (a! <= b && b <= max));
  });
}
export const isCron = (s: unknown): s is string => {
  if (typeof s !== "string") return false;
  const fs = s.trim().split(/\s+/);
  return fs.length === 5 && fs.every((f, i) => cronField(f, CRON_MAX[i]!));
};

function rangeMap(v: unknown, key: string, keyRe: RegExp): string | null {
  if (v === undefined) return null;
  if (!isObj(v)) return `${key} 必须是对象`;
  for (const [k, r] of Object.entries(v)) {
    if (!keyRe.test(k)) return `${key} 的键 ${k} 不合法`;
    if (!isRange(r)) return `${key}.${k} 的版本范围 ${String(r)} 不合法`;
  }
  return null;
}

function contribution(id: string, point: ExtPoint, c: unknown): string | null {
  if (!isObj(c) || typeof c.id !== "string") return `${point} 的每项都要有 id`;
  const where = `${point}/${c.id}`;
  if ("scoped" in EXT_POINTS[point]) {
    if (!SHORT_RE.test(c.id)) return `${where}: 集合名只能是小写字母开头的字母数字 _ -`;
    if (c.fields !== undefined && !(isObj(c.fields) && Object.values(c.fields).every((t) => (FIELD_TYPES as readonly unknown[]).includes(t)))) return `${where}: fields 的类型只能是 ${FIELD_TYPES.join("/")}`;
    if (c.index !== undefined && !(strList(c.index, SHORT_RE) && (c.index as string[]).length <= 4)) return `${where}: index 最多 4 个字段`;
    return null;
  }
  if (!c.id.startsWith(`${id}.`) || c.id.length > 96) return `${where}: id 必须以插件 id "${id}." 开头`;
  for (const k of ["before", "after", "reads", "writes"] as const) if (c[k] !== undefined && !strList(c[k], /^[\w.:-]{1,96}$/)) return `${where}: ${k} 必须是字符串数组`;
  const allowed = pipeFields(point);
  if (cardOf(point) === "pipeline" && !(c.writes as string[] | undefined)?.length) return `${where}: pipeline 贡献要写 writes (可写: ${allowed.join(", ")})`;
  if (c.writes !== undefined && !(c.writes as string[]).every((f) => allowed.includes(f))) return `${where}: writes 只能是 ${allowed.join(", ") || "(此扩展点不可写)"}`;
  if (point === THEMES_POINT) return themeEntryError(id, where, c);
  if (point === THEME_POINT && !(isThemePalette(c.light) && isThemePalette(c.dark))) return `${where}: light / dark 只能写 ${THEME_TOKENS.join(", ")} (${THEME_LOCKED.join(", ")} 锁定), 值是 #RRGGBB 或 #RRGGBBAA`;
  if (cardOf(point) === "layered" && c.type !== undefined && !(FIELD_TYPES as readonly unknown[]).includes(c.type)) return `${where}: type 不合法`;
  if (point === "settings" && (typeof c.title !== "string" || !c.title.trim())) return `${where}: 设置项要写 title`;
  if (point === "commands") {
    if (typeof c.title !== "string" || !c.title.trim()) return `${where}: 命令要写 title`;
    const e = c.run === undefined ? null : commandRun(c.run);
    if (e) return `${where}: ${e}`;
    if (c.shortcut !== undefined && (typeof c.shortcut !== "boolean" || (c.shortcut && c.run === undefined))) return `${where}: shortcut 是布尔, 且命令要写 run`;
  }
  if (point === "widgets" && c.panel !== undefined) {
    const errs = validateSpace({ id: "w", title: "w", panels: [c.panel] });
    if (errs.length) return `${where}: panel 不合法: ${errs[0]}`;
  }
  if (point === MOUNTS_POINT) return null;
  if (point === PLUGIN_FRONTENDS_POINT) {
    const e = frontendDeclError(c);
    return e ? `${where}: ${e}` : null;
  }
  if (point === ACTIONS_POINT) {
    const e = actionError(c);
    return e ? `${where}: ${e}` : null;
  }
  if (point === VIEWS_POINT && c.legacy !== undefined && !(typeof c.legacy === "string" && SHORT_RE.test(c.legacy) && !(ITEM_TYPES as readonly string[]).includes(c.legacy))) return `${where}: legacy 是已删掉的旧组件类型名`;
  if (point === "core.chat.renderer" && !(oneOf(c.density, CHAT_DENSITY) && oneOf(c.bubble, CHAT_BUBBLE) && oneOf(c.time, CHAT_TIME) && (c.avatar === undefined || typeof c.avatar === "boolean"))) {
    return `${where}: density 只能是 ${CHAT_DENSITY.join("/")}, bubble 只能是 ${CHAT_BUBBLE.join("/")}, time 只能是 ${CHAT_TIME.join("/")}, avatar 是布尔`;
  }
  return null;
}

function budget(b: unknown): string | null {
  if (b === undefined) return null;
  if (!isObj(b)) return "budget 必须是对象";
  if (b.cron !== undefined && !isCron(b.cron)) return "budget.cron 必须是 5 段 cron";
  if (b.agentPoll !== undefined && !(b.agentPoll === 0 || (Number.isInteger(b.agentPoll) && (b.agentPoll as number) >= MIN_AGENT_POLL_S))) return `budget.agentPoll 只能是 0 (长连) 或不小于 ${MIN_AGENT_POLL_S} 秒`;
  if (b.requestsPerDay !== undefined && !(Number.isInteger(b.requestsPerDay) && (b.requestsPerDay as number) >= 0)) return "budget.requestsPerDay 必须是非负整数";
  const vp = b.viewPoll;
  if (vp !== undefined && !(isObj(vp) && Number.isInteger(vp.everySec) && (vp.everySec as number) >= MIN_VIEW_POLL_S && typeof vp.why === "string" && vp.why.trim() && vp.why.length <= MAX_POLL_WHY)) return `budget.viewPoll 要写 {everySec: 不小于 ${MIN_VIEW_POLL_S} 的整数, why: 不超过 ${MAX_POLL_WHY} 字的理由}`;
  return null;
}

/** v2 附加字段的校验; 返回错误文字, 没问题返回 null。 */
export function checkExtras(raw: Record<string, unknown>): string | null {
  const id = raw.id as string;
  const api = raw.api ?? PLUGIN_API_LEGACY;
  if (!(PLUGIN_APIS as readonly unknown[]).includes(api)) return `api 只能是 ${PLUGIN_APIS.join(" / ")}`;
  if (api === PLUGIN_API_LEGACY) {
    for (const k of ["engines", "requires", "optional", "provides", "conflicts", "contributes", "emits", "listens", "permissions", "budget", "server", "clients", "builtWith", "kind", TENANCY_FIELD, SHARES_FIELD]) if (raw[k] !== undefined) return `用 ${k} 需要 "api": "${PLUGIN_API}"`;
    return null;
  }
  if (!isObj(raw.engines) || !isRange(raw.engines.aioa)) return "api 2 需要 engines.aioa 版本范围";
  const agent = (raw.agent ?? {}) as Record<string, unknown>;
  if (agent.interval !== undefined && !(Number.isInteger(agent.interval) && (agent.interval as number) >= MIN_AGENT_POLL_S)) return `agent.interval 不能小于 ${MIN_AGENT_POLL_S} 秒, 更快请用长连 (hxaioa watch)`;
  for (const k of ["requires", "optional", "provides"] as const) {
    const e = rangeMap(raw[k], k, SERVICE_RE);
    if (e) return e;
  }
  const e = rangeMap(raw.conflicts, "conflicts", /^[\w.-]+$/);
  if (e) return e;
  if (raw.contributes !== undefined) {
    if (!isObj(raw.contributes)) return "contributes 必须是对象";
    for (const [p, list] of Object.entries(raw.contributes)) {
      if (!isExtPoint(p)) return `没有扩展点 ${p}, 可用: ${Object.keys(EXT_POINTS).join(", ")}`;
      if (!Array.isArray(list) || list.length > MAX_LIST) return `contributes.${p} 必须是数组`;
      const seen = new Set<string>();
      for (const c of list) {
        const ce = contribution(id, p, c);
        if (ce) return ce;
        const cid = (c as Contribution).id;
        if (seen.has(cid)) return `${p}/${cid} 重复`;
        seen.add(cid);
      }
      if (cardOf(p) === "single" && !((raw.permissions as unknown[] | undefined) ?? []).includes(PERM_REPLACE)) return `替换核心扩展点 ${p} 需要权限 ${PERM_REPLACE}`;
      if (isServerPoint(p) && list.some((c) => !hostOnly(p, c)) && raw.server !== true) return `${p} 由服务端插件代码执行, 只有 "server": true 的插件能贡献`;
    }
  }
  if (raw.emits !== undefined && !(strList(raw.emits, EVENT_RE) && (raw.emits as string[]).every((ev) => ev.startsWith(`${id}.`)))) return `emits 的事件名必须以 "${id}." 开头`;
  if (raw.listens !== undefined && !strList(raw.listens, EVENT_RE)) return "listens 必须是事件名数组";
  const badCore = ((raw.listens as string[] | undefined) ?? []).find((ev) => ev.startsWith(`${CORE_FROM}.`) && !isCoreEvent(ev));
  if (badCore) return `内核没有事件 ${badCore}, 可用: ${CORE_EVENTS.join(", ")}`;
  if (raw.permissions !== undefined && !(Array.isArray(raw.permissions) && raw.permissions.every(isPermission))) return "permissions 里有不认识的权限";
  if (raw.server !== undefined && typeof raw.server !== "boolean") return "server 只能是 true / false";
  const net = ((raw.permissions as string[] | undefined) ?? []).find(isServerPerm);
  if (net && raw.server !== true) return `${net} 只给带服务端代码的插件 ("server": true)`;
  return kindError(raw) ?? tenancyError(raw) ?? sharesError(raw) ?? shareRunError(raw) ?? viewRefError(raw) ?? mountRefError(raw) ?? frontendRefError(raw) ?? budget(raw.budget);
}

/** themes 的一项: id 是 <插件 id>.<主题 id>, file 是 themes/<主题 id>.json; 文件内容由 parseThemeFile 查 (市场 CI 与服务端拉源)。 */
function themeEntryError(id: string, where: string, c: Record<string, unknown>): string | null {
  const m = typeof c.file === "string" ? THEME_FILE_RE.exec(c.file) : null;
  if (!m) return `${where}: file 要写插件目录里的 themes/<主题 id>.json`;
  if (c.id !== `${id}.${m[1]}`) return `${where}: id 要写 "${id}.${m[1]}" (与文件名对应)`;
  return null;
}

/** 每个插件至多 MAX_THEMES 个主题; kind: "theme" 的纯主题插件至少一个, 不带服务端代码, Agent 与别的扩展点。 */
function kindError(raw: Record<string, unknown>): string | null {
  const contrib = (raw.contributes ?? {}) as Record<string, unknown[]>;
  const n = contrib[THEMES_POINT]?.length ?? 0;
  if (n > MAX_THEMES) return `contributes.${THEMES_POINT} 至多 ${MAX_THEMES} 个`;
  if (raw.kind === undefined) return null;
  if (raw.kind !== PLUGIN_KIND_THEME) return `kind 只能是 "${PLUGIN_KIND_THEME}"`;
  if (n < 1) return `纯主题插件要有 1 到 ${MAX_THEMES} 个 contributes.${THEMES_POINT}`;
  const other = Object.keys(contrib).find((p) => p !== THEMES_POINT);
  if (other) return `纯主题插件只能贡献 ${THEMES_POINT}, 不能有 ${other}`;
  if (raw.server === true || raw.agent !== undefined) return "纯主题插件不能带服务端代码或 Agent";
  return null;
}

// 只挂宿主原生页的 mounts 不跑插件代码, 只有清单的插件也能声明
const hostOnly = (p: ExtPoint, c: unknown): boolean => p === MOUNTS_POINT && isObj(c) && c.view === undefined && c.host !== undefined;

/** 面板里的 plugin_view 组件只能指向本插件 contributes.views 声明过的界面。 */
function viewRefError(raw: Record<string, unknown>): string | null {
  const contrib = (raw.contributes ?? {}) as Partial<Record<ExtPoint, Contribution[]>>;
  const views = new Set((contrib.views ?? []).map((v) => v.id));
  for (const w of contrib.widgets ?? []) {
    const bad = (w.panel?.items ?? []).find((it) => it.type === ITEM_PLUGIN_VIEW && !views.has(String(it.props?.view)));
    if (bad) return `widgets/${w.id}: 组件 ${bad.id} 的 props.view 要写本插件 contributes.views 里的 id`;
  }
  return null;
}

/** 自带前端 (#2624): fallback 是本插件 views 里的界面, 声明了就要高危权限 ui.webview。 */
function frontendRefError(raw: Record<string, unknown>): string | null {
  const contrib = (raw.contributes ?? {}) as Partial<Record<ExtPoint, Contribution[]>>;
  const list = contrib[PLUGIN_FRONTENDS_POINT] ?? [];
  if (!list.length) return null;
  if (!((raw.permissions as unknown[] | undefined) ?? []).includes(PERM_WEBVIEW)) return `contributes.${PLUGIN_FRONTENDS_POINT} 需要权限 ${PERM_WEBVIEW}`;
  const views = new Set((contrib.views ?? []).map((v) => v.id));
  const bad = list.find((f) => !views.has(String(f.fallback)));
  return bad ? `${PLUGIN_FRONTENDS_POINT}/${bad.id}: fallback 要写本插件 contributes.views 里的 id` : null;
}

/** 插槽挂载 (#214): 插槽登记过, 界面是本插件的, 图标在目录里, 每插槽不超限。 */
function mountRefError(raw: Record<string, unknown>): string | null {
  const contrib = (raw.contributes ?? {}) as Partial<Record<ExtPoint, Contribution[]>>;
  return mountsError(raw.id as string, contrib.mounts, new Set((contrib.views ?? []).map((v) => v.id)), isUiIcon);
}

/** 命令的 run.share 必须指向清单 shares 里声明过的 type。 */
function shareRunError(raw: Record<string, unknown>): string | null {
  const types = ((raw[SHARES_FIELD] as ShareDecl[] | undefined) ?? []).map((s) => s.type);
  const cmds = ((raw.contributes as Record<string, Contribution[]> | undefined)?.commands ?? []) as Contribution[];
  const bad = cmds.find((c) => c.run && "share" in c.run && !types.includes(c.run.share));
  return bad ? `commands/${bad.id}: run.share 要写清单 shares 里的 type` : null;
}
