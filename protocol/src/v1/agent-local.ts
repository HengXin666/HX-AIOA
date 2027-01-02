import { API_V1 } from "./constants";
import { PATH_CTX, type CtxWork } from "./ctx";
import { isFamilyProduct } from "./agent-kinds";
import type { DispatchFailKind } from "./dispatch-fail";

// 本地 Agent 适配器 (#2419, LoLi-PR L4): 本地令牌和云 Agent 同一种 "人", 同一份人员池, 同一套状态与换人规则
// 状态上报 POST /ctx/status (要 read), 取消 / 续跑经 POST /ctx/ctl (要 dispatch, 只能发给同一颁发人的本地令牌), 指令随 ctx listen 下发 (帧 ctl)

export type AgentWorking = { phase: string; task?: string; progress?: { done: number; total: number }; ts: number };
export const AGENT_BLOCKED_REASONS = ["auth", "quota", "need_human", "dep"] as const;
export type AgentBlockedReason = (typeof AGENT_BLOCKED_REASONS)[number];
export type AgentBlocked = { reason: AgentBlockedReason; detail?: string; until?: number };
export const AGENT_BLOCKED_LABEL: Record<AgentBlockedReason, string> = { auth: "没登录", quota: "没额度", need_human: "要人", dep: "等依赖" };
// product 取本地产品 id (isFamilyProduct local); protectedPaths / deploy 由服务端按颁发默认值补上 (见 AGENT_LOCAL_GUARD), 上报里带了也以默认值为准
export type AgentCaps = { models: string[]; runTests: boolean; writeRepo: boolean; product: string; protectedPaths?: string[]; deploy?: boolean };
export type AgentQuota = { left: number | null; resetAt?: number };
export type AgentCtl = { op: "cancel"; thread?: string } | { op: "resume"; session: string; checkpoint?: string };
export type AgentCtlOp = AgentCtl["op"];
export const AGENT_CTL_OPS: readonly AgentCtlOp[] = ["cancel", "resume"];
// 下发给 ctx listen 的帧: 离线时留在令牌的信箱, 上线 (listen 连上) 按 at 顺序补投, 回 ack 前一直在信箱里
export const FRAME_CTL = "ctl";
export type AgentCtlFrame = { t: typeof FRAME_CTL; id: string; ctl: AgentCtl; at: number; by: string };

// 默认权限收窄 (#2419 第 6 点): 新颁本地令牌不带部署权限, 写代码的不许改 tests/ 与 .github/; 实际拦截在 L6 的 CODEOWNERS 与分支规则, 这里只给默认值与显示
export const AGENT_LOCAL_PROTECTED_PATHS: readonly string[] = ["tests/", ".github/"];
export type AgentGuard = { deploy: false; protectedPaths: string[] };
export const AGENT_LOCAL_GUARD: AgentGuard = { deploy: false, protectedPaths: [...AGENT_LOCAL_PROTECTED_PATHS] };
export const agentGuardLine = (g: AgentGuard): string => `不许部署; 不许改 ${g.protectedPaths.join(" ")}`;

// 上报体: 四项任意组合; working / blocked 给 null 是清掉; ack 是收到的 ctl 帧 id (从信箱移除)
export type CtxStatusReq = { working?: AgentWorking | null; blocked?: AgentBlocked | null; caps?: AgentCaps; quota?: AgentQuota; ack?: string[] };
// blockedAt: 这次阻塞 (同一原因) 从什么时候起, 影子换人记 age 用
export type AgentLocalState = { working?: AgentWorking; blocked?: AgentBlocked; blockedAt?: number; caps?: AgentCaps; quota?: AgentQuota; seen?: number };
export type CtxStatusResult = { ok: true; state: AgentLocalState; inbox: number };
// 令牌行上落库的部分: 能力与阻塞变了才写 (阻塞要在 DO 回收后仍挡住派活), 在干活与额度只在内存; inbox 是没 ack 的 ctl 帧
// blockedRoom: 阻塞上报时带的群 (ctx status --room), "需要我" 点开去那里 (#2544)
export type CtxGrantLocal = { caps?: AgentCaps; blocked?: AgentBlocked; blockedAt?: number; blockedRoom?: string; inbox?: AgentCtlFrame[] };
export const AGENT_INBOX_MAX = 20;

export type CtxCtlReq = { to: string; ctl: AgentCtl };
export type CtxCtlResult = { id: string; to: string; delivered: boolean; inbox: number };
export const PATH_CTX_STATUS = `${PATH_CTX}/status`;
export const PATH_CTX_CTL = `${PATH_CTX}/ctl`;

// 人员池里的本地 Agent 一行 (ctx agents --json 的 locals): online 是此刻有 ctx listen 长连; can / why 是选人判据 (localPickBlock)
// beat / lost (失联判定): 最近一次心跳 (listen 长连的 ping 或状态上报), 配了阈值且超时才带 lost
export type CtxLocalAgent = { id: string; name: string; kind: "local"; product?: string; online: boolean; seen?: number; beat?: number; lost?: boolean; working?: AgentWorking; blocked?: AgentBlocked; caps?: AgentCaps; quota?: AgentQuota; guard: AgentGuard; inbox: number; line: string; can: boolean; why?: string };
// 账号登录的两端读人员池的本地行 (#2496): 两端进不了 /ctx/*, 这里回登录人名下的同一份 locals; 次行照画 line (localLine), 两端不另拼
export const PATH_LOCAL_AGENTS = `${API_V1}/local-agents`;
export type LocalAgents = { locals: CtxLocalAgent[]; now: number };
export const LOCAL_POOL_TITLE = "本地 Agent";
export const LOCAL_PICK_CAN = "可派";
export const LOCAL_PICK_NO = "不派";
export const LOCAL_LOST_LABEL = "失联";
// 失联判定 (#2430 遗留, 接心跳超时): 心跳取 ctx listen 长连的 ping (DO 自动回 pong 的时刻), 连上的时刻与 POST /ctx/status 上报里最近的一次;
// 多久没心跳算失联取 L0 (#2420) 报告, 报告前不拍数: 主人设置 ctx.local.lost.after (毫秒) 没配就是影子, 只把各自静默多久记进送达簿, 不判失联
export const SETTING_LOCAL_LOST_AFTER = "ctx.local.lost.after";
/** 配了的失联阈值 (正整数毫秒), 没配或不合法给 undefined (影子)。 */
export const localLostAfterOf = (v: unknown): number | undefined => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : undefined);
/** 失联: 配了阈值, 有过心跳, 且最近一次心跳离现在超过阈值; 没心跳记录的判不了, 不算。 */
export const localLostOf = (beat: number | undefined, now: number, after: number | undefined): boolean => after !== undefined && beat !== undefined && now - beat > after;
// 每轮对账记一份各本地令牌静默多久 (影子, 给 L0 统计分布定阈值): silent 是离最近一次心跳的毫秒
export type LocalBeat = { gid: string; name: string; online: boolean; silent: number; lost?: boolean };
// 影子换人 (#2419 第 5 点): 阈值取 L0 报告前只记不换; why 是本该换的原因, age 是从信号起算的毫秒 (L0 统计分布用)
export const LOCAL_SWAP_WHY = ["blocked_auth", "blocked_quota", "no_ack", "lost"] as const;
export type LocalSwapWhy = (typeof LOCAL_SWAP_WHY)[number];
// kind: 按派活没接成的分类归 (dispatchFailOfLocal), 要人 / 等依赖 / 在线只是没 ack 的没有, 离线又没 ack 的归 timeout (失联)
export type LocalSwapShadow = { gid: string; name: string; why: LocalSwapWhy; age: number; at: number; swap: boolean; kind?: DispatchFailKind };

const STR_MAX = 200;
const MODELS_MAX = 20;
const PATHS_MAX = 20;
const ACK_MAX = AGENT_INBOX_MAX;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = STR_MAX): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const optStr = (v: unknown): boolean => v === undefined || str(v);
const ms = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

function workingOf(v: unknown, now: number): AgentWorking | string {
  if (!isObj(v) || !str(v.phase)) return "working.phase 必填 (短语, 最多 200 字)";
  if (!optStr(v.task)) return "working.task 需为字符串";
  const p = v.progress;
  if (p !== undefined && (!isObj(p) || !count(p.done) || !count(p.total) || (p.done as number) > (p.total as number))) return "working.progress 需为 {done, total} 且 done <= total";
  return { phase: v.phase, ...(v.task ? { task: v.task as string } : {}), ...(p ? { progress: { done: (p as Obj).done as number, total: (p as Obj).total as number } } : {}), ts: ms(v.ts) ? v.ts : now };
}

function blockedOf(v: unknown): AgentBlocked | string {
  if (!isObj(v) || !(AGENT_BLOCKED_REASONS as readonly unknown[]).includes(v.reason)) return `blocked.reason 只能是 ${AGENT_BLOCKED_REASONS.join(" / ")}`;
  if (!optStr(v.detail)) return "blocked.detail 需为字符串";
  if (v.until !== undefined && !ms(v.until)) return "blocked.until 需为毫秒时间戳";
  return { reason: v.reason as AgentBlockedReason, ...(v.detail ? { detail: v.detail as string } : {}), ...(v.until !== undefined ? { until: v.until as number } : {}) };
}

function capsOf(v: unknown): AgentCaps | string {
  if (!isObj(v)) return "caps 需为对象";
  if (!Array.isArray(v.models) || v.models.length > MODELS_MAX || !v.models.every((m) => str(m))) return `caps.models 需为字符串数组 (最多 ${MODELS_MAX} 个)`;
  if (typeof v.runTests !== "boolean" || typeof v.writeRepo !== "boolean") return "caps.runTests / caps.writeRepo 需为 true 或 false";
  if (!isFamilyProduct("local", v.product)) return "caps.product 需为本地产品 id";
  const extra = v.protectedPaths;
  if (extra !== undefined && (!Array.isArray(extra) || extra.length > PATHS_MAX || !extra.every((p) => str(p)))) return "caps.protectedPaths 需为字符串数组";
  return { models: v.models as string[], runTests: v.runTests, writeRepo: v.writeRepo, product: v.product as string };
}

function quotaOf(v: unknown): AgentQuota | string {
  if (!isObj(v) || !(v.left === null || (typeof v.left === "number" && Number.isFinite(v.left) && v.left >= 0))) return "quota.left 需为非负数或 null (不知道)";
  if (v.resetAt !== undefined && !ms(v.resetAt)) return "quota.resetAt 需为毫秒时间戳";
  return { left: v.left as number | null, ...(v.resetAt !== undefined ? { resetAt: v.resetAt as number } : {}) };
}

/** POST /ctx/status 请求体校验: 合法给规整后的上报, 否则给原因。至少要有一项。 */
export function parseStatus(v: unknown, now = Date.now()): CtxStatusReq | string {
  if (!isObj(v)) return "请求体需为对象";
  const out: CtxStatusReq = {};
  if (v.working !== undefined) {
    const w = v.working === null ? null : workingOf(v.working, now);
    if (typeof w === "string") return w;
    out.working = w;
  }
  if (v.blocked !== undefined) {
    const b = v.blocked === null ? null : blockedOf(v.blocked);
    if (typeof b === "string") return b;
    out.blocked = b;
  }
  if (v.caps !== undefined) {
    const c = capsOf(v.caps);
    if (typeof c === "string") return c;
    out.caps = c;
  }
  if (v.quota !== undefined) {
    const q = quotaOf(v.quota);
    if (typeof q === "string") return q;
    out.quota = q;
  }
  if (v.ack !== undefined) {
    if (!Array.isArray(v.ack) || v.ack.length > ACK_MAX || !v.ack.every((x) => str(x))) return `ack 需为 ctl 帧 id 数组 (最多 ${ACK_MAX} 个)`;
    out.ack = v.ack as string[];
  }
  return Object.keys(out).length ? out : "working / blocked / caps / quota / ack 至少给一项";
}

/** POST /ctx/ctl 请求体校验。 */
export function parseCtl(v: unknown): CtxCtlReq | string {
  if (!isObj(v) || !str(v.to)) return "to 必填: 本地 Agent 的令牌 id 或名字";
  const c = v.ctl;
  if (!isObj(c) || !(AGENT_CTL_OPS as readonly unknown[]).includes(c.op)) return `ctl.op 只能是 ${AGENT_CTL_OPS.join(" / ")}`;
  if (c.op === "cancel") return optStr(c.thread) ? { to: v.to, ctl: { op: "cancel", ...(c.thread ? { thread: c.thread as string } : {}) } } : "ctl.thread 需为字符串";
  if (!str(c.session)) return "resume 要 ctl.session (会话 id)";
  if (!optStr(c.checkpoint)) return "ctl.checkpoint 需为字符串";
  return { to: v.to, ctl: { op: "resume", session: c.session, ...(c.checkpoint ? { checkpoint: c.checkpoint as string } : {}) } };
}

/** 上报并进状态: 给了的项覆盖, null 清掉, 没给的不动; 能力补上颁发默认的护栏。 */
export function applyStatus(cur: AgentLocalState, req: CtxStatusReq, now: number, guard: AgentGuard = AGENT_LOCAL_GUARD): AgentLocalState {
  const next: AgentLocalState = { ...cur, seen: now };
  if (req.working !== undefined) req.working ? (next.working = req.working) : delete next.working;
  if (req.blocked === null) {
    delete next.blocked;
    delete next.blockedAt;
  } else if (req.blocked) {
    if (cur.blocked?.reason !== req.blocked.reason) next.blockedAt = now;
    next.blocked = req.blocked;
  }
  if (req.caps) next.caps = { ...req.caps, protectedPaths: [...guard.protectedPaths], deploy: guard.deploy };
  if (req.quota) next.quota = req.quota;
  return next;
}

const UNTIL_FMT = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hour12: false });
export const localClock = (at: number): string => UNTIL_FMT.format(at);

/** 两端与 CLI 同一句状态: "工作中 · 写测试 · 3/5", "阻塞 · 没额度 · 18:00 恢复", "阻塞 · 要人: <一句话>", 在线没报状态是 "在听", 离线是 "离线"; 失联 (lost 给最近心跳时刻) 压过其余: "失联 · 最后心跳 18:00"。 */
export function localLine(s: AgentLocalState, online: boolean, clock: (at: number) => string = localClock, lost?: number): string {
  if (lost !== undefined) return `${LOCAL_LOST_LABEL} · 最后心跳 ${clock(lost)}`;
  const b = s.blocked;
  if (b) {
    const label = AGENT_BLOCKED_LABEL[b.reason];
    const head = b.reason === "need_human" && b.detail ? `阻塞 · ${label}: ${b.detail}` : ["阻塞", label, ...(b.detail ? [b.detail] : [])].join(" · ");
    return b.until ? `${head} · ${clock(b.until)} 恢复` : head;
  }
  const w = s.working;
  if (w) return ["工作中", w.phase, ...(w.task ? [w.task] : []), ...(w.progress ? [`${w.progress.done}/${w.progress.total}`] : [])].join(" · ");
  return online ? "在听" : "离线";
}

// 派活要的能力: 要跑测试的活不派给 runTests:false 的, 要写仓库的不派给 writeRepo:false 的
export type LocalNeed = { runTests?: boolean; writeRepo?: boolean };

/** 选人判据: 失联 (心跳超时), 离线, 阻塞 (到恢复时刻前), 能力不够都不派; 可派给空串。 */
export function localPickBlock(r: Pick<CtxLocalAgent, "online" | "blocked" | "caps"> & { lost?: boolean }, need: LocalNeed = {}, now = Date.now()): string {
  if (r.lost) return "失联 (心跳超时)";
  if (!r.online) return "离线 (没有 ctx listen 长连)";
  if (r.blocked && !(r.blocked.until !== undefined && r.blocked.until <= now)) return `阻塞 · ${AGENT_BLOCKED_LABEL[r.blocked.reason]}`;
  if (need.runTests && !r.caps?.runTests) return "不能跑测试";
  if (need.writeRepo && !r.caps?.writeRepo) return "不能写仓库";
  return "";
}

/** 派活候选的本地一侧 (切点 ctx.dispatch.pick / ctx.advance.pick, 影子期只列不派): localPickBlock 放行的; 没在干活的在前, 剩余额度多的在前 (不知道的排后), 再按名字。 */
export function localPickCore<T extends Pick<CtxLocalAgent, "name" | "online" | "blocked" | "caps" | "working" | "quota"> & { lost?: boolean }>(rows: readonly T[], need: LocalNeed = {}, now = Date.now()): T[] {
  const left = (r: T) => r.quota?.left ?? -1;
  return rows.filter((r) => !localPickBlock(r, need, now)).sort((a, b) => Number(!!a.working) - Number(!!b.working) || left(b) - left(a) || a.name.localeCompare(b.name));
}

/** 在线状态里的工作状态 (两端已有的 typing 行与工作轨照它画): 阻塞走回合态 blocked, 在干活走 working, live 是同一句状态。 */
export function localWork(s: AgentLocalState, online: boolean, now: number): CtxWork | undefined {
  if (s.blocked) return { state: "working", turn: "blocked", live: localLine(s, online), at: now };
  if (s.working) return { state: "working", turn: "working", live: localLine(s, online), at: s.working.ts };
  return undefined;
}

/** 失败分类 (切点 dispatch.fail.classify 的本地一侧): 没额度归 no_quota, 没登录归 no_auth, 失联归 timeout; 要人 / 等依赖不是派活没接成, 不计。 */
export function dispatchFailOfLocal(x: { blocked?: Pick<AgentBlocked, "reason">; lost?: boolean }): DispatchFailKind | undefined {
  if (x.blocked?.reason === "quota") return "no_quota";
  if (x.blocked?.reason === "auth") return "no_auth";
  return x.lost ? "timeout" : undefined;
}

/** 本地失败的影子计数 (#2492): 影子换人记录按派活没接成的分类各计几次; 只记, 不并进 fails 与 ctx_fail (不挡选人, 不进量化), 给 L0 定阈值用。 */
export function localFailCounts(list: readonly Pick<LocalSwapShadow, "kind">[]): Partial<Record<DispatchFailKind, number>> {
  const out: Partial<Record<DispatchFailKind, number>> = {};
  for (const s of list) if (s.kind) out[s.kind] = (out[s.kind] ?? 0) + 1;
  return out;
}

/**
 * 切点 agent.local.swap 的 core (影子期): 上报 blocked{auth|quota} 判为本该换; 信箱里有没 ack 的指令只记它等了多久 (age), 不下结论, 等 L0 报告给出时限;
 * 失联 (影子判定, #2492): 离线 (online 为 false, 没有 ctx listen 长连) 且有没 ack 的指令, 归 timeout; 影子期 swap 恒为 false, 只记不换。没有信号给 null。
 * 心跳超时 (lost, 配了 ctx.local.lost.after 才有): 记 why lost, age 是离最近心跳多久, 归 timeout; 阻塞 (没额度 / 没登录) 优先。
 */
export function localSwapCore(x: { gid: string; name: string; state: AgentLocalState; oldestUnacked?: number; online?: boolean; lost?: boolean; beat?: number; now: number }): LocalSwapShadow | null {
  const b = x.state.blocked;
  const base = { gid: x.gid, name: x.name, at: x.now, swap: false };
  const kind = dispatchFailOfLocal({ ...(b ? { blocked: b } : {}) });
  if (b && kind) return { ...base, why: b.reason === "quota" ? "blocked_quota" : "blocked_auth", age: Math.max(0, x.now - (x.state.blockedAt ?? x.now)), kind };
  if (x.lost) return { ...base, why: "lost", age: Math.max(0, x.now - (x.beat ?? x.now)), kind: "timeout" };
  if (x.oldestUnacked === undefined) return null;
  const lost = dispatchFailOfLocal({ lost: x.online === false });
  return { ...base, why: "no_ack", age: Math.max(0, x.now - x.oldestUnacked), ...(lost ? { kind: lost } : {}) };
}
