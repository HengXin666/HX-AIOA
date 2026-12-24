import { AGENT_INIT_VERSION, type AgentProduct, agentAdapterOf, sessionState, type AgentSession, type AgentSessionRead, type CtxGrant, type HxoaActivity, type HxoaAgentActivity, type HxoaState, type HxoaToken, type MappedAgent, type MappedAgentState, type Mapping, type MappingStatus, type WsBindStatus, withBinds } from "@hx-aioa/protocol";
import { ApiFail } from "../http";
import type { MappingStore } from "./mapping";
import type { HxoaHub } from "./plugin";
import { observeAgents, obsOfStatus } from "./cards";
import { ensurePush } from "./push";
import type { HxoaService } from "./service";

// 群信息 "工作区" 段的读法 (设计第 4 节): 页面开着才读, 同一映射 5 秒内只打一次 hxoad, 算在建映射账号的额度里
export const STATUS_CACHE_MS = 5000;
const NOT_FOUND = 404;

/** 状态词与 hxoa 本机面板同一套判断 (hxoa web/ui activity/model.ts status): 在跑或 2 分钟内有操作 → 在做; 计划做完 → 已结束; 2 到 30 分钟 → 等待; 更久 → 空闲。 */
export function agentState(a: HxoaAgentActivity | undefined): MappedAgentState {
  if (!a) return "idle";
  if (a.state === "working") return "working";
  if (a.plan && a.plan.steps.length > 0 && a.plan.done >= a.plan.steps.length) return "ended";
  return a.state === "idle" ? "waiting" : "idle";
}

const latest = (lanes: HxoaAgentActivity[]) => lanes.reduce<HxoaAgentActivity | undefined>((a, b) => (!a || Date.parse(b.last) > Date.parse(a.last) ? b : a), undefined);

const PENDING = { initVersion: 0 };

/** 读一个 Agent 的会话 (P12): 最新一轮的状态, 第几轮, 全部轮次 (新的在前, 旧的一律保留)。 */
export function sessionRead(store: MappingStore, grant: CtxGrant, version: number): AgentSessionRead {
  const history = store.sessions(grant.id);
  const cur = history[0] ?? null;
  return { via: cur?.via ?? agentAdapterOf(grant.product).sessionVia(grant.target), state: sessionState(cur ?? PENDING, version), gen: cur?.gen ?? 0, initVersion: cur?.initVersion ?? 0, version, ended: !!cur?.endedAt, current: cur, history };
}

const sessionCols = (s: AgentSession | null): Pick<MappedAgent, "session" | "gen"> => (s ? { session: sessionState(s, AGENT_INIT_VERSION), gen: s.gen } : { session: sessionState(PENDING, AGENT_INIT_VERSION) });

/** 一个连接令牌一行: 有子 Agent 时取最近有动静的那条活动; 经映射接入的带会话状态。 */
function agentRow(t: HxoaToken, lanes: HxoaAgentActivity[], grant: string | undefined, store: MappingStore, productOf: ProductOf): MappedAgent {
  const a = latest(lanes);
  const last = a ? Date.parse(a.last) : NaN;
  const product = grant ? productOf(grant) : undefined;
  return {
    tok: t.id,
    ...(grant ? { grant } : {}),
    ...(product ? { product } : {}),
    name: t.label || t.id,
    state: agentState(a),
    ...(a?.plan ? { planStep: a.plan.done, planTotal: a.plan.steps.length } : {}),
    ...(a?.ckpt ? { ckpt: a.ckpt } : {}),
    ...(t.worker?.branch ? { branch: t.worker.branch } : {}),
    ...(Number.isFinite(last) ? { last } : {}),
    online: t.online,
    ...(grant ? sessionCols(store.session(grant)) : {}),
  };
}

/** 推送拼出的行补上主人点的产品与会话状态, 和轮询的行一致。 */
function withGrant(a: MappedAgent, store: MappingStore, productOf: ProductOf): MappedAgent {
  if (!a.grant) return a;
  const product = productOf(a.grant);
  return { ...a, ...(product ? { product } : {}), ...sessionCols(store.session(a.grant)) };
}

/** hxoad 离线时没删成的连接令牌: 这次读到在线就补删, hxoa 说已经没有了也算删成; 还没删成的留着下次。 */
async function retryRevokes(svc: HxoaService, store: MappingStore, conn: string, toks: readonly string[]): Promise<void> {
  for (const tok of toks) {
    try {
      await svc.deleteToken(conn, tok);
      store.revokedNow(conn, tok);
    } catch (e) {
      if (e instanceof ApiFail && e.status === NOT_FOUND) store.revokedNow(conn, tok);
    }
  }
}

/** 外接令牌主人点的产品 (界面给 Hark 标 "在 Hark 对话里发需求, 它在那里回复"); 读不到返回 undefined。 */
export type ProductOf = (grant: string) => AgentProduct | undefined;
const NO_PRODUCT: ProductOf = () => undefined;

/**
 * 切点 workspace.status.read 的 core: 实现: 用建映射账号的管理令牌并行读 state 与 activity, 只留映射的工作区。
 * state 读不到或工作区没了就是离线; activity 读不到 (hxoa 太老, 偶发错误) 只少计划与检查点, 不算离线。
 */
export async function readStatus(svc: HxoaService, store: MappingStore, m: Mapping, now = Date.now(), productOf: ProductOf = NO_PRODUCT, seen?: (s: HxoaState, a: HxoaActivity | null) => void): Promise<MappingStatus> {
  const offline: MappingStatus = { online: false, checkedAt: now, agents: [] };
  const [state, act] = await Promise.all([svc.state(m.conn).catch(() => null), svc.activity(m.conn).catch((): HxoaActivity | null => null)]);
  if (state) seen?.(state, act);
  const ws = state?.workspaces.find((w) => w.id === m.ws);
  if (!ws) return offline;
  // 吊销过的不再列, 不管这次补删成没成
  const revoked = store.unrevoked(m.conn);
  if (revoked.length) await retryRevokes(svc, store, m.conn, revoked);
  const lanes = (act?.agents ?? []).filter((a) => a.ws === m.ws);
  const grants = new Map(store.links(m.conn).map((l) => [l.tok, l.grant]));
  const agents = ws.tokens.filter((t) => !revoked.includes(t.id)).map((t) => agentRow(t, lanes.filter((a) => a.tok === t.id), grants.get(t.id), store, productOf));
  return { online: true, checkedAt: now, ...(ws.name ? { wsName: ws.name } : {}), agents };
}

/**
 * 切点 workspace.status.read 的 core: 实现 (#612 P10): hxoad 推送新鲜时用推送 (不打 hxoad), 3 分钟没心跳给离线;
 * 没收到过心跳就轮询, 轮询读到在线时顺手补登记推送 (按重试间隔)。
 */
async function readBind(hub: HxoaHub, m: Mapping, origin: string, now: number, productOf: ProductOf): Promise<MappingStatus> {
  const grants = new Map(hub.mappings.links(m.conn).map((l) => [l.tok, l.grant]));
  const pushed = hub.live.status(m, grants, hub.mappings.unrevoked(m.conn), now);
  if (pushed) return { ...pushed, agents: pushed.agents.map((a) => withGrant(a, hub.mappings, productOf)) };
  hub.origin = origin;
  let act: HxoaActivity | null = null;
  const s = await readStatus(hub.of(m.owner), hub.mappings, m, now, productOf, (st, a) => {
    hub.live.seed(m.conn, st);
    act = a;
  });
  if (s.online) await ensurePush(hub, m.owner, m.conn, origin, now);
  // 进度卡也跟轮询走 (#612 P11): 轮询才有当前步骤标题与卡点
  const core = hub.core();
  if (s.online && core) await observeAgents(core, hub, m.conn, obsOfStatus(m, s, act), now).catch((e: unknown) => console.error("进度卡更新失败:", e));
  return s;
}

/** 多个绑定 (#700): 每个绑定照单个映射读, 合成一份; 至少一个在线算在线, 每行带所在的接入与工作区。 */
export async function readMapped(hub: HxoaHub, m: Mapping, origin: string, now = Date.now(), productOf: ProductOf = NO_PRODUCT): Promise<MappingStatus> {
  const parts = await Promise.all(m.binds.map((b) => readBind(hub, withBinds(m, [b]), origin, now, productOf)));
  const binds: WsBindStatus[] = m.binds.map((b, i) => {
    const name = parts[i]!.wsName ?? b.name;
    return { conn: b.conn, ws: b.ws, ...(name ? { name } : {}), ...(b.host ? { host: b.host } : {}), ...(b.note ? { note: b.note } : {}), online: parts[i]!.online };
  });
  const wsName = binds[0]?.name;
  return {
    online: parts.some((p) => p.online),
    checkedAt: Math.min(...parts.map((p) => p.checkedAt)),
    ...(wsName ? { wsName } : {}),
    binds,
    agents: parts.flatMap((p, i) => p.agents.map((a) => ({ ...a, conn: m.binds[i]!.conn, ws: m.binds[i]!.ws }))),
  };
}

type Entry = { at: number; status: Promise<MappingStatus> };

/** 按映射缓存 5 秒, 同时到的请求共用一次读; 读失败不进缓存。 */
export class StatusCache {
  private readonly hits = new Map<string, Entry>();

  constructor(private readonly ttl = STATUS_CACHE_MS) {}

  get(m: Mapping, read: () => Promise<MappingStatus>, now = Date.now()): Promise<MappingStatus> {
    const key = this.key(m);
    const hit = this.hits.get(key);
    if (hit && now - hit.at < this.ttl) return hit.status;
    const status = read();
    this.hits.set(key, { at: now, status });
    status.catch(() => this.hits.delete(key));
    return status;
  }

  drop(m: Pick<Mapping, "owner" | "binds">): void {
    this.hits.delete(this.key(m));
  }

  /** 推送改了这条接入的状态: 用到它的映射都重读。 */
  dropConn(conn: string): void {
    for (const k of this.hits.keys()) if (k.split("\n").slice(1).includes(conn)) this.hits.delete(k);
  }

  private key = (m: Pick<Mapping, "owner" | "binds">) => [m.owner, ...m.binds.flatMap((b) => [b.conn, b.ws])].join("\n");
}
