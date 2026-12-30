import { ctxWorkOf, type CtxChatBots, type CtxWork } from "./ctx";

// 网关接入的云 Agent 在线判定 (#861): 能连上网关就是在线 · 待命, 工作中另标, 连不上或出口被拦才离线并带原因; 安卓 proto GatewayOnline.kt 同表
// 切点 agent.gateway.online: (令牌, 群, 现在) → { reach? }; core 不认识网关, 给空; 云 Agent 插件按最近一次对网关的请求或 /health 探测给
export const POINT_GATEWAY_ONLINE = "agent.gateway.online";
// ok: 最近一次对网关的请求 (转发, 盯梢, 额度, /health 探测) 拿到了回应; at: 那次的时间 (ms); reason: 不通的原因
export type CtxReach = { ok: boolean; at: number; reason?: string };
export type CtxOnlineState = "working" | "standby" | "offline" | "relink";
export type CtxOnline = { state: CtxOnlineState; label: string; reason?: string };
export const CTX_ONLINE_LABEL: Record<CtxOnlineState, string> = { working: "工作中", standby: "在线 · 待命", offline: "离线", relink: "需重接" };
// 连通结论这么久内算数; 服务端过了一半就重新探测
export const CTX_REACH_FRESH_MS = 5 * 60_000;
// 连通变了 (通断, 原因) 或结论比上次推的新了半个新鲜期, 服务端推给看得到这个 Agent 的群成员 (#1719 第三刀), 右栏不再每分钟重读
export const CTX_REACH_FRAME = "ctx_reach";
export const CTX_REACH_PUSH_MS = CTX_REACH_FRESH_MS / 2;
export type CtxReachFrame = { t: typeof CTX_REACH_FRAME; channel: string; bot: string; reach: CtxReach };
// 本群在读变了 (派活颁令牌, 报到, 收回, #1913): 服务端按各人视图推整份在读, 端上就地换, 不再整份重读 GET chats/{群}/ctx
export const CTX_BOTS_FRAME = "ctx_bots";
export type CtxBotsFrame = { t: typeof CTX_BOTS_FRAME; channel: string; view: CtxChatBots };
/** 右栏下一次要重读在读 (让服务端补探) 的时刻: 最早一个连通结论过半个新鲜期时; 一个结论都没有给 null (等推送, 不空转)。 */
export function reachDueAt(reaches: readonly (CtxReach | undefined)[]): number | null {
  const ats = reaches.flatMap((r) => (r ? [r.at + CTX_REACH_PUSH_MS] : []));
  return ats.length ? Math.min(...ats) : null;
}
export const REACH_REASON = { net: "连不上网关", auth: "网关拒绝了访问令牌", blocked: "出口被上游拦了", down: "网关出错", stale: "很久没连上网关" } as const;
const REASON_MAX = 80;

/** 一次对网关请求的结果换成连通: status 为 null 是没拿到回应 (断网, 超时); 401 令牌, 403 出口被拦, 5xx 网关出错, 其余 (含 404 / 429) 算连得上。 */
export function reachOf(status: number | null, at: number, cause = ""): CtxReach {
  const c = cause.replace(/\s+/g, " ").trim().slice(0, REASON_MAX);
  const bad = (r: string) => ({ ok: false, at, reason: c ? `${r} (${c})` : r });
  if (status === null) return bad(REACH_REASON.net);
  if (status === 401) return bad(`${REACH_REASON.auth} (401)`);
  if (status === 403) return bad(`${REACH_REASON.blocked} (403)`);
  if (status >= 500) return bad(`${REACH_REASON.down} (${status})`);
  return { ok: true, at };
}

/**
 * 一个 Agent 现在算哪种 (#861): typing 是它在在线状态 typing 里的条目 (没有 work 的是读写 Agent 自报的处理中), 还在干活就是工作中;
 * 长连或拉取在听, 或 reach 在新鲜期内连得上, 是在线 · 待命; 连不上带原因离线, 连通结论过期写很久没连上, 什么都不知道就是离线。
 * ws (#2024): 工作区不通的整句 (wsBlockLine, 服务端按 wsBlockOf 给), 有它就离线带原因, 哪怕回合在跑, 不显示成能干活。
 * relink (#2415): 接入失效 (接入说明的对话丢了或标过需重接) 的原因, 有它就是需重接, 不显示成在线待命。
 */
export function ctxOnlineOf(x: { typing?: { work?: CtxWork } | null; listening?: boolean; reach?: CtxReach | null; ws?: string | null; relink?: string | null }, now: number): CtxOnline {
  const at = (state: CtxOnlineState, reason?: string): CtxOnline => ({ state, label: CTX_ONLINE_LABEL[state], ...(reason ? { reason } : {}) });
  if (x.relink) return at("relink", x.relink);
  if (x.ws) return at("offline", x.ws);
  if (x.typing && ctxWorkOf(x.typing, now).state === "working") return at("working");
  if (x.listening) return at("standby");
  const r = x.reach;
  if (!r) return at("offline");
  if (!r.ok) return at("offline", r.reason || REACH_REASON.net);
  return now - r.at < CTX_REACH_FRESH_MS ? at("standby") : at("offline", REACH_REASON.stale);
}
