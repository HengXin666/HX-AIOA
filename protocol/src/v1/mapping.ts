import { isFamilyProduct } from "./agent-kinds";
import { API_V1 } from "./constants";
import type { AgentProduct, CtxPerm, CtxScope } from "./ctx";
import { domainTarget } from "./projects";
import type { HxoaCkpt } from "./plugin-hxoa-activity";

// 工作区映射 (#612, 设计 docs/design/workspace-mapping.md): 项目 / 域 / 群 对应哪台 hxoad 上的哪个工作区; 群 > 域 > 项目, 近的覆盖远的
export const MAPPING_LEVELS = ["room", "domain", "project"] as const;
export type MappingLevel = (typeof MAPPING_LEVELS)[number];
export const MAPPING_LEVEL_LABEL: Record<MappingLevel, string> = { room: "群", domain: "域", project: "项目" };
export type MappingScope = Extract<CtxScope, { kind: MappingLevel }>;

export type Mapping = { id: string; scope: MappingScope; conn: string; ws: string; owner: string; created: number };
export type MappingHit = { mapping: Mapping; level: MappingLevel };
export type MappingPlace = { project: string; domain?: string; channel: string };

// 映射颁发的外接令牌与 hxoa 令牌不过期, 只能手动吊销 (主人 2026-12-12); 用最大值而不是 0, 过期清理的 SQL 比较不用特判
export const MAPPING_TOKEN_EXPIRES = Number.MAX_SAFE_INTEGER;

// 一条授权 = 外接令牌 (主键) + 关联的 hxoa 连接令牌, 一起颁发, 一起吊销
export type AgentLink = { grant: string; conn: string; tok: string };

// 云 Agent 会话: 第一次发初始化提示, 之后派活复用同一个对话; 独立的新任务可以重置, gen 每次重置加一 (主人 2026-12-12)
export const AGENT_SESSION_VIA = ["gateway", "manual"] as const;
export type AgentSessionVia = (typeof AGENT_SESSION_VIA)[number];
// endedAt: 外接令牌吊销时标上, 记录留着; agentId: 网关上的 Agent, 第一次发到它当前的对话
type SessionBase = { grant: string; gen: number; initVersion: number; initAt?: number; resetAt?: number; endedAt?: number };
export type AgentSession = SessionBase &
  ({ via: "gateway"; gateway: string; agentId: string; accountId?: string; projectId?: string } | { via: "manual"; gateway?: never; agentId?: never; accountId?: never; projectId?: never });
// 只在自己对话里派活的产品 (#612 "Hark 的边界"): 会话固定 manual, 外接令牌只有读与发 (发只归档每轮回复), 不在群里报到与领单; 是切点 agent.kinds 的默认值
export const MANUAL_PRODUCTS: readonly AgentProduct[] = ["hark"];
// Hark 这类: 读群上下文, 发只用来把每轮回复归档到群 (初始化提示里写明), 不收群消息 (没有 listen)
export const MANUAL_PERMS: readonly CtxPerm[] = ["read", "send"];
// 接入时选了网关账号 (target, #640) 就走网关, Hark 也一样; 没选且是 MANUAL_PRODUCTS 才手动贴
export const sessionViaOf = (product: AgentProduct | undefined, target?: unknown): AgentSessionVia => (!target && product && MANUAL_PRODUCTS.includes(product) ? "manual" : "gateway");
/** 接入窗口, 群信息工作区段与进度卡的标注, 如 "在 Hark 对话里发需求, 它在那里回复"。 */
export const manualDispatchLine = (productName: string): string => `在 ${productName} 对话里发需求, 它在那里回复`;
// 派活时选: 继续当前会话 (默认) 或 新任务, 重置会话
export const DISPATCH_MODES = ["continue", "reset"] as const;
export type DispatchMode = (typeof DISPATCH_MODES)[number];
export const DISPATCH_MODE_LABEL: Record<DispatchMode, string> = { continue: "继续当前会话", reset: "新任务, 重置会话" };
export const DISPATCH_MODE_DEFAULT: DispatchMode = "continue";
// 这一次派活前要先发什么: 整段初始化, 增量说明, 或什么都不补
export type SessionStep = "init" | "delta" | "reuse";
export const AGENT_SESSION_STATES = ["ready", "pending", "stale"] as const;
export type AgentSessionState = (typeof AGENT_SESSION_STATES)[number];
export const AGENT_SESSION_STATE_LABEL: Record<AgentSessionState, string> = { ready: "已初始化", pending: "待初始化", stale: "待补说明" };
// 初始化提示 (提示词 agent-init) 的版本: 改了要 Agent 重新知道的内容时加一, 已初始化的会话下一次派活只补增量说明 (agent-init-delta)
export const AGENT_INIT_VERSION = 1;

// 手动产品 (Hark) 不经网关, 主人自己把 text 贴进对话; line 说贴到哪
export type ManualPaste = { line: string; text: string };
export const MANUAL_PASTE_LINE = { init: "在同一个对话里发这段", reset: "新开一个对话, 发这段初始化提示", reuse: "在原对话里发这句" } as const;
// 网关接入的云 Agent 第一次派活要给: 哪条网关上的哪个 Agent
export type SessionTarget = { gateway: string; agentId: string; accountId?: string; projectId?: string };
// 派活 (P11 经切点 agent.session.dispatch 调): step 是这次补了什么, session 是派完后的当前会话
export type AgentDispatched = { step: SessionStep; session: AgentSession; messageId?: string; manual?: ManualPaste };
// 重置会话: 新一轮会话; Hark 返回要贴的初始化提示
export type AgentSessionReset = { session: AgentSession; manual?: ManualPaste };
// 读会话: current 是最新一轮 (没派过活为 null), history 是全部轮次, 新的在前, 旧的一律保留
export type AgentSessionRead = { via: AgentSessionVia; state: AgentSessionState; gen: number; initVersion: number; version: number; ended: boolean; current: AgentSession | null; history: AgentSession[] };

/** 当前初始化提示版本为 version 时, 下一次派活前要补什么; 没发过 (或刚重置) 发整段, 版本落后只补增量。 */
export function sessionStep(s: Pick<SessionBase, "initVersion" | "initAt">, version: number): SessionStep {
  if (!s.initAt || s.initVersion <= 0) return "init";
  return s.initVersion < version ? "delta" : "reuse";
}

export const sessionState = (s: Pick<SessionBase, "initVersion" | "initAt">, version: number): AgentSessionState =>
  ({ init: "pending", delta: "stale", reuse: "ready" } as const)[sessionStep(s, version)];

/** 重置: 新开对话 (gen + 1, 清初始化与网关对话); 旧对话一律保留不删, 留给主人回看与排查, 派活只认最新一轮 (主人 2026-12-12 01:48)。 */
export function resetSession(s: AgentSession, now: number): AgentSession {
  const base = { grant: s.grant, gen: s.gen + 1, initVersion: 0, resetAt: now };
  if (s.via === "manual") return { ...base, via: "manual" };
  return { ...base, via: "gateway", gateway: s.gateway, agentId: s.agentId, ...(s.accountId ? { accountId: s.accountId } : {}) };
}

// 群信息 "工作区" 段的四个状态, 与 hxoa 本机面板同词
export const MAPPED_AGENT_STATES = ["working", "waiting", "idle", "ended"] as const;
export type MappedAgentState = (typeof MAPPED_AGENT_STATES)[number];
export const MAPPED_AGENT_STATE_LABEL: Record<MappedAgentState, string> = { working: "在做", waiting: "等待", idle: "空闲", ended: "已结束" };

export type MappedAgent = {
  tok: string;
  grant?: string;
  // 经映射接入时主人点的产品; Hark 这类 MANUAL_PRODUCTS 界面要标 "在 Hark 对话里发需求, 它在那里回复"
  product?: AgentProduct;
  name: string;
  state: MappedAgentState;
  planStep?: number;
  planTotal?: number;
  ckpt?: HxoaCkpt;
  branch?: string;
  last?: number;
  // hxoa 算的: 连接令牌 3 分钟内有请求
  online?: boolean;
  session?: AgentSessionState;
  // 会话第几轮 (重置一次加一); 没派过活不带
  gen?: number;
};
// wsName: 映射的工作区在 hxoa 上的名字, 读到 state 才有
export type MappingStatus = { online: boolean; checkedAt: number; wsName?: string; agents: MappedAgent[] };
// GET 群的工作区: 没有映射时 mapping 为 null; ownerGone: 建映射的人已看不到这个范围 (退出项目或被移出群), 映射仍在, 管理员可删
export type ChatWorkspace = { mapping: null } | (MappingHit & { status: MappingStatus; ownerGone?: boolean });

export const PATH_MAPPING = `${API_V1}/mappings/{scope}`;
export const PATH_CHAT_WORKSPACE = `${API_V1}/chats/{channel}/workspace`;
export const PATH_CHAT_WORKSPACE_AGENT = `${PATH_CHAT_WORKSPACE}/agents/{tok}`;
export const PATH_CHAT_WORKSPACE_AGENT_RESET = `${PATH_CHAT_WORKSPACE_AGENT}/reset`;
export const PATH_CHAT_WORKSPACE_AGENT_SESSION = `${PATH_CHAT_WORKSPACE_AGENT}/session`;

const PROJECT_PREFIX = "j:";
const DOMAIN_PREFIX = domainTarget("");
// 地址里的 {scope}: 项目与域用自己的 id, 群加 r: 前缀, 群名再怎么起都不会和项目 / 域撞
const ROOM_KEY_PREFIX = "r:";
export const mappingScopeKey = (s: MappingScope): string => (s.kind === "room" ? `${ROOM_KEY_PREFIX}${s.channel}` : s.id);

const ID_MAX = 128;
const TEXT_MAX = 2000;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= ID_MAX;
const isText = (v: unknown): v is string => typeof v === "string" && v.length <= TEXT_MAX;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isCount = isTime;
const opt = (o: Obj, k: string) => o[k] !== undefined && o[k] !== null;
const OBJ = "要是对象";

class Bad extends Error {}
const need = (ok: boolean, at: string, what: string) => {
  if (!ok) throw new Bad(`${at}: ${what}`);
};
function parsed<T>(f: () => T): T | string {
  try {
    return f();
  } catch (e) {
    if (e instanceof Bad) return e.message;
    throw e;
  }
}

function scopeOf(v: unknown, at: string): MappingScope {
  need(isObj(v), at, OBJ);
  const o = v as Obj;
  if (o.kind === "room") {
    need(isId(o.channel), `${at}.channel`, "要是非空字符串");
    return { kind: "room", channel: o.channel as string };
  }
  const prefix = o.kind === "project" ? PROJECT_PREFIX : o.kind === "domain" ? DOMAIN_PREFIX : null;
  need(prefix !== null, `${at}.kind`, `只能是 ${MAPPING_LEVELS.join(" / ")}`);
  need(isId(o.id) && (o.id as string).startsWith(prefix!) && (o.id as string).length > prefix!.length, `${at}.id`, `要以 ${prefix} 开头`);
  return { kind: o.kind, id: o.id } as MappingScope;
}

/** 地址里的 {scope} 反解; 认不出返回 null。 */
export function parseMappingScopeKey(key: string): MappingScope | null {
  if (key.startsWith(ROOM_KEY_PREFIX)) return key.length > ROOM_KEY_PREFIX.length ? { kind: "room", channel: key.slice(ROOM_KEY_PREFIX.length) } : null;
  const kind = key.startsWith(PROJECT_PREFIX) ? "project" : key.startsWith(DOMAIN_PREFIX) ? "domain" : null;
  const r = kind ? parsed(() => scopeOf({ kind, id: key }, "scope")) : null;
  return r && typeof r !== "string" ? r : null;
}

/** 校验一条映射; 不合格时返回指明字段的错误文字。 */
export function parseMapping(raw: unknown): Mapping | string {
  return parsed(() => {
    need(isObj(raw), "mapping", OBJ);
    const o = raw as Obj;
    for (const k of ["id", "conn", "ws", "owner"]) need(isId(o[k]), k, "要是非空字符串");
    need(isTime(o.created), "created", "要是毫秒时间戳");
    return { id: o.id as string, scope: scopeOf(o.scope, "scope"), conn: o.conn as string, ws: o.ws as string, owner: o.owner as string, created: o.created as number };
  });
}

function ckptOf(v: unknown, at: string): HxoaCkpt {
  need(isObj(v), at, OBJ);
  const o = v as Obj;
  need(isText(o.phase) && isText(o.decision) && isText(o.at) && (!opt(o, "result") || isText(o.result)), at, "要有 phase, decision 与 at");
  return { phase: o.phase as string, decision: o.decision as string, ...(opt(o, "result") ? { result: o.result as string } : {}), at: o.at as string };
}

function agentOf(v: unknown, at: string): MappedAgent {
  need(isObj(v), at, OBJ);
  const o = v as Obj;
  need(isId(o.tok), `${at}.tok`, "要是非空字符串");
  need(isText(o.name) && (o.name as string).length > 0, `${at}.name`, "要是非空字符串");
  need((MAPPED_AGENT_STATES as readonly unknown[]).includes(o.state), `${at}.state`, `只能是 ${MAPPED_AGENT_STATES.join(" / ")}`);
  need(!opt(o, "grant") || isId(o.grant), `${at}.grant`, "要是非空字符串");
  need(!opt(o, "product") || isFamilyProduct("cloud", o.product) || isFamilyProduct("local", o.product), `${at}.product`, "要是已知的产品 id");
  need(!opt(o, "planStep") || isCount(o.planStep), `${at}.planStep`, "要是非负整数");
  need(!opt(o, "planTotal") || isCount(o.planTotal), `${at}.planTotal`, "要是非负整数");
  need(!opt(o, "planStep") || !opt(o, "planTotal") || (o.planStep as number) <= (o.planTotal as number), `${at}.planStep`, "不能大于 planTotal");
  need(!opt(o, "branch") || isText(o.branch), `${at}.branch`, "要是字符串");
  need(!opt(o, "last") || isTime(o.last), `${at}.last`, "要是毫秒时间戳");
  need(!opt(o, "online") || typeof o.online === "boolean", `${at}.online`, "要是布尔");
  need(!opt(o, "session") || (AGENT_SESSION_STATES as readonly unknown[]).includes(o.session), `${at}.session`, `只能是 ${AGENT_SESSION_STATES.join(" / ")}`);
  need(!opt(o, "gen") || isCount(o.gen), `${at}.gen`, "要是非负整数");
  const pick = <K extends keyof MappedAgent>(k: K) => (opt(o, k) ? { [k]: o[k] as MappedAgent[K] } : {});
  return {
    tok: o.tok as string,
    ...pick("grant"),
    ...pick("product"),
    name: o.name as string,
    state: o.state as MappedAgentState,
    ...pick("planStep"),
    ...pick("planTotal"),
    ...(opt(o, "ckpt") ? { ckpt: ckptOf(o.ckpt, `${at}.ckpt`) } : {}),
    ...pick("branch"),
    ...pick("last"),
    ...pick("online"),
    ...pick("session"),
    ...pick("gen"),
  };
}

/** 校验映射的在线状态与连着的 Agent。 */
export function parseMappingStatus(raw: unknown): MappingStatus | string {
  return parsed(() => {
    need(isObj(raw), "status", OBJ);
    const o = raw as Obj;
    need(typeof o.online === "boolean", "online", "要是布尔");
    need(isTime(o.checkedAt), "checkedAt", "要是毫秒时间戳");
    need(!opt(o, "wsName") || (isText(o.wsName) && (o.wsName as string).length > 0), "wsName", "要是非空字符串");
    need(Array.isArray(o.agents), "agents", "要是数组");
    return { online: o.online as boolean, checkedAt: o.checkedAt as number, ...(opt(o, "wsName") ? { wsName: o.wsName as string } : {}), agents: (o.agents as unknown[]).map((a, i) => agentOf(a, `agents[${i}]`)) };
  });
}

const levelKey = (place: MappingPlace, level: MappingLevel): string | null =>
  level === "room" ? place.channel : level === "domain" ? (place.domain ? domainTarget(place.domain) : null) : place.project;
const scopeKey = (s: MappingScope): string => (s.kind === "room" ? s.channel : s.id);

/** 这个群该用哪条映射: 群 > 域 > 项目, 取最近一层; 同一层有多条 (不该有) 取最新建的, 结果不随顺序变。 */
export function resolveMapping(maps: readonly Mapping[], place: MappingPlace): MappingHit | null {
  for (const level of MAPPING_LEVELS) {
    const key = levelKey(place, level);
    if (!key) continue;
    const hit = maps.filter((m) => m.scope.kind === level && scopeKey(m.scope) === key).sort((a, b) => b.created - a.created || (a.id < b.id ? -1 : 1))[0];
    if (hit) return { mapping: hit, level };
  }
  return null;
}

// GET 范围的映射: mapping 是这一层自己的, effective 是按继承实际生效的 (项目层两者相同)
export type MappingRead = { mapping: Mapping | null; effective: MappingHit | null };
// PUT 范围的映射: 选自己的一条 hxoa 接入与其中一个工作区
export type MappingSetInput = { conn: string; ws: string };
// 吊销某个 Agent: pending 为 true 时 hxoad 离线, 连接令牌等它在线时补删
export type WorkspaceRevoke = { ok: true; pending: boolean };

/** 校验 PUT 的请求体; 不合格时返回指明字段的错误文字。 */
export function parseMappingSet(raw: unknown): MappingSetInput | string {
  return parsed(() => {
    need(isObj(raw), "body", OBJ);
    const o = raw as Obj;
    for (const k of ["conn", "ws"]) need(isId(o[k]), k, "要是非空字符串");
    return { conn: o.conn as string, ws: o.ws as string };
  });
}
