// 换人 (#998 换人闭环, #1853 服务端自动换): 该不该换, 候选与切点 agent.dispatch.fail 的 core; CLI ctx swap 与服务端自动换人用同一份
import { pickTier, quotaAmple, type PickRow } from "./agent-pick";
import { quotaErrorLike, quotaPick, type QuotaCandidate } from "./agent-quota";
import type { CtxQuotaMeter } from "./ctx";
import type { CtxBridgeState } from "./ctx-bridges";
import { DISPATCH_DECLINE_RE } from "./dispatch-fail";

// 失败原因: 无额度, 不可派 (#2024: 选人闸门 409 与工作区没接上 422, 以前混进无额度), 仅本地使用 (403), 网络, 502, 未确认 (超时未回复, 没开工, 送达后没报到)
export type DispatchFailCause = "quota" | "blocked" | "local" | "network" | "502" | "unconfirmed";
export const DISPATCH_FAIL_CAUSE_TEXT: Record<DispatchFailCause, string> = { quota: "无额度", blocked: "不可派", local: "仅本地使用", network: "网络", 502: "502", unconfirmed: "未确认" };
export type CtxDispatchAgent = { gateway: string; agentId: string; name: string };
// 走到换人这步不再原样重试 (core 只对网络 / 502 的第 1 次重试)
export const SWAP_ATTEMPT = 2;
const SAME_RETRIES = 1;
// 候选加分 (折进 left): 额度充足的 (#1589) 压过同平台, 同平台再压过剩余百分比
const AMPLE_BONUS = 2000;
const SAME_PLATFORM_BONUS = 1000;
// 同一件活自动换人最多换这么多次 (接手的也没开工再换一次), 再不成交给调度方
export const AUTO_SWAP_MAX = 2;

// 桥接令牌上自动换人的记号 (令牌 JSON 里的可选字段): handover 是它接手的那件活 (原派活那条 seq, 原来是谁, 第几次自动换), 报到时转给它; autoSwap 是没换成的原因与时刻
// handover.reinit (#2234): 这把是拒接 / 工作区未装后同一 Agent 规范初始化的新对话, 再拒接就换人, 不再重接
export type CtxGrantSwap = { handover?: { seq: number; from: string; n: number; reinit?: true }; autoSwap?: { at: number; why: string } };
type SwapBridge = { state: CtxBridgeState; reason?: string; quotaLeft?: number };
export type SwapAgent = Partial<PickRow> & { gateway: string; agentId: string; name: string; platform?: string; quotaMeters?: CtxQuotaMeter[] };
const idOf = (a: { gateway: string; agentId: string }) => `${a.gateway}/${a.agentId}`;

/** 该不该换: 超时未回复算未确认; 异常里额度用完 (quotaLeft 为 0) 或原因像额度的算无额度, 其余 (投递 / 回复失败, 没开工) 算 502; 进行中 / 空闲 / 待确认不换。 */
export function swapCause(b: SwapBridge): DispatchFailCause | undefined {
  if (b.state === "timeout") return "unconfirmed";
  if (b.state !== "error") return undefined;
  return b.quotaLeft === 0 || quotaErrorLike(b.reason ?? "") ? "quota" : "502";
}

/** 先重接再换人的那类 (#2234, #2352): 回复拒接 / 工作区没开, 或报到后工作区自检没过 (桥接原因以 wsBlock 开头); 服务端自动换与 CLI ctx swap 同一判据, 先同一 Agent 规范初始化新对话, 重接过还不行才换人。 */
export const swapReinitWs = (b: { state: CtxBridgeState; reason?: string; wsBlock?: string }): boolean => b.state === "error" && !!b.wsBlock && !!b.reason?.startsWith(b.wsBlock);
export const swapReinitFirst = (b: { state: CtxBridgeState; reason?: string; wsBlock?: string }): boolean => (b.state === "error" && DISPATCH_DECLINE_RE.test(b.reason ?? "")) || swapReinitWs(b);

/** 候选: 不是它, 不在别的桥接里, 且按派活同一套规则可派 (pickTier: 不忙, 额度够, 不是仅本地使用, 没拒接过, #1853 线上曾选中仅本地使用的账号); 额度充足的排前 (#1589), 同平台次之。 */
export function swapCandidates(agents: readonly SwapAgent[], origin: { gateway: string; agentId: string }, bridged: ReadonlySet<string>): QuotaCandidate[] {
  const o = agents.find((a) => idOf(a) === idOf(origin));
  return agents
    .filter((a) => idOf(a) !== idOf(origin) && !bridged.has(idOf(a)) && pickTier({ busy: false, ...a }) !== undefined)
    .map((a) => ({ id: idOf(a), name: a.name, left: a.quotaLeft! + (quotaAmple(a) ? AMPLE_BONUS : 0) + (o?.platform && a.platform === o.platform ? SAME_PLATFORM_BONUS : 0) }));
}

/** agent.dispatch.fail 的 core: 网络 / 502 第 1 次原样重试; 否则换候选里分最高的, 没有就放弃。 */
export function dispatchFailCore(x: { cause: DispatchFailCause; attempt: number; candidates: readonly QuotaCandidate[] }): { retry?: boolean; to?: string; skip?: boolean } {
  if ((x.cause === "network" || x.cause === "502") && x.attempt <= SAME_RETRIES) return { retry: true };
  const to = quotaPick(x.candidates);
  return to ? { to: to.id } : { skip: true };
}

// 自动换人写进转发记录原因与群里系统行的说法: 只写事实
export const SWAP_NONE = { candidate: "没有不忙, 额度够, 不在别的桥接里的", skip: "切点放弃换人", spent: `已自动换过 ${AUTO_SWAP_MAX} 次`, base: "服务刚重启还没收到过外接令牌请求, 下一轮对账再换", hold: "议题卡写明在等主人或本人动作, 点头前不换" } as const;
export const swapDoneTail = (to: string): string => `已自动换给 ${to}, 它报到后把原来那条活转给它`;
// #1853: 同议题已有空闲 / 在干的接入, 原活转给它, 不另接新人
export const swapPassTail = (to: string, working?: boolean): string => `已转给议题里${working ? "在干" : "空闲"}的 ${to}`;
export const swapNoneTail = (none: string): string => `没有自动换人: ${none}`;
export const swapHandedNote = (from: string): string => `(这句话原本 @ 的是 ${from}, ${from} 没开工, 自动转给了你)`;
// #2234: 拒接 / 工作区未装不是终态: 先收回旧令牌, 同一 Agent 带工作区开新对话直送接入说明 (规范初始化), 报到后转原活; 重接后再拒接才换人
export const SWAP_DECLINE_WHY = "回复拒接或工作区未装";
// #2352: 报到后工作区自检没过 (wsBlockOf 判不通) 同一条路: 先带工作区规范初始化重接, 重接过还不通才换人
export const SWAP_WS_WHY = "报到后工作区自检没过";
export const swapReinitTail = (name: string): string => `正在重接: 已给 ${name} 规范初始化新对话 (带工作区), 它报到后把原来那条活转给它`;
export const swapReinitNote = (from: string): string => `(这句话原本 @ 的是 ${from}, 上一个对话拒接或工作区未装, 已按接入说明规范初始化新对话重接, 原活转给你)`;
