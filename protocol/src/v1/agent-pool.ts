import { CTX_BRIDGE_TIMEOUT_MS } from "./ctx";
import type { CtxBridgeState } from "./ctx-bridges";

// 人员池 (#1251): Agent 都是通用的, 派活先复用已接入且桥接空闲的; 一行同时看清它在哪个议题, 在干什么, 额度

/** 一个网关 Agent 现有的桥接令牌 (同一 Agent 有多把时取在跑的, 否则最近活动的)。 */
// wsBlock (#2024): 工作区不通的原因 (wsBlockOf, 自检没过或接入没带工作区); 不可派, 不算在干活, 带工作区再派时自动收回重接, 也可 hxaioa ctx reconnect 一句话重开
export type CtxAgentBridge = { id: string; name: string; room: string; topic?: number; state: CtxBridgeState; reason?: string; lastActive: number; wsBlock?: string };
/** 复用回执: 原来在哪个议题 (在群里待命时没有); name / state (#1853): 同议题已有别人接着 (空闲, 在干, 待报到), 复用它没接新人。 */
export type CtxBridgeReused = { from?: number; name?: string; state?: CtxBridgeState };

/** 桥接上这些状态的不能派: 在跑, 待报到, 超时没回, 异常 (后两种交给 ctx swap)。 */
export const POOL_BLOCKED: readonly CtxBridgeState[] = ["working", "pending", "timeout", "error"];
/** 忙: 有回合在跑或待报到 (报到时限内; 过了时限是超时未回复, 不算忙), 不派第二件。 */
export const POOL_BUSY: readonly CtxBridgeState[] = ["working", "pending"];
/** 在干活: 只算回合真在跑的; 待报到 (接入说明送到了还没报到) 是忙, 但没开工, 不算在干活 (#1795); 工作区不通的不算 (#2024)。 */
export const POOL_WORKING: readonly CtxBridgeState[] = ["working"];

/** 同议题已有这些状态的接入就不再接新人 (#1853): 空闲, 在干, 待报到 (报到时限内; 过时限是超时, 不算)。 */
export const POOL_HELD: readonly CtxBridgeState[] = ["idle", "working", "pending"];
export const bridgeBlocked = (b: CtxAgentBridge | undefined): boolean => !!b && POOL_BLOCKED.includes(b.state);
export const bridgeWorking = (b: CtxAgentBridge | undefined): boolean => !!b && POOL_WORKING.includes(b.state) && !b.wsBlock;
export const bridgeBusy = (b: CtxAgentBridge | undefined): boolean => !!b && POOL_BUSY.includes(b.state);

/** 复用不铸新令牌时, 令牌至少还要剩这么久, 否则照旧接新的。 */
export const POOL_REUSE_MIN_LEFT_MS = 3_600_000;
export const POOL_ERR_BUSY = (name: string, topic?: number) => `${name} 正在${topic ? `议题 #${topic}` : "群里"}干活, 换空闲的 (hxaioa ctx pool)`;

// 选人闸门 (#1266): 一人同时只做一件, 忙的跳过; 上一回合叫不醒, 拒绝接活, 额度失败的剔出可派, 不再选
export const POOL_ERR_STUCK = (name: string, reason?: string) => `${name} 上一回合没成${reason ? ` (${reason})` : ""}, 已从可派名单剔掉, 换一位 (hxaioa ctx pool)`;
// 明确拒绝接活 (接入没接对, 如 "接不了外部派下来的活"): 只看短回复, 免得长篇正文里的字眼误判
const REFUSE_MAX = 400;
const REFUSE_RE = /(接不了|不能接|无法接|没法接|不接受?|拒绝接|拒绝执行)(这|此|你的|外部|别人|群里|陌生人)?(个|件|条|种)?(派|安排|交)?(下来|过来|来)?的?(活|任务|需求|派单|工作)|I (?:can(?:'|no)t|won't|am not able to) (?:accept|take on|take) (?:this|that|external|outside)? ?(?:task|job|work|assignment)/i;
const REFUSE_CLIP = 60;
/** 回复是明确拒绝接活就给原因 (带原话前一段), 否则 undefined。 */
export function refusalOf(reply: string): string | undefined {
  const t = reply.trim();
  if (!t || t.length > REFUSE_MAX) return undefined;
  const m = REFUSE_RE.exec(t);
  if (!m) return undefined;
  const said = t.replace(/\s+/g, " ").slice(0, REFUSE_CLIP);
  return `它回复拒绝接活 ("${said}${t.length > REFUSE_CLIP ? "…" : ""}"), 接入方式不对, 请接入它的人检查后再用`;
}

// 开工确认 (#1266): 转发后这么久还没 run.started / 首条回复, 问一次网关会话, 上游不在跑就判失败, 不挂 31 分钟假在做
export const CTX_BRIDGE_START_MS = 5 * 60_000;
export const BRIDGE_REASON = {
  unstarted: `@ 后 ${CTX_BRIDGE_START_MS / 60_000} 分钟没开工 (网关收下了, 上游一直没开始), 换一位或请接入它的人看下网关`,
  stalled: `开工后 ${CTX_BRIDGE_TIMEOUT_MS / 60_000} 分钟没动静也没回调, 换一位或再 @ 一次`,
  // 截止时这条没开始, 但网关说它还忙着前一件 (#25885): 排在后面, 照工作中续等, 不判没开工 / 没动静
  queued: "网关在忙前一件, 这条排在后面",
  // 回合中途断了 (#2403), 落成出错带原因进回执, 不当已完成: 上游报 interrupted / error 收尾 (BotArk #111 游标丢失, 连续取不到), 问不清忙闲到兜底时限, 盯梢取不到过了时限
  interrupted: "上游报这一回合中断了 (没有正常收尾), 已做的在卡上; 再 @ 一次接着做或换一位",
  unsure: `${CTX_BRIDGE_TIMEOUT_MS / 60_000} 分钟问不清网关忙闲 (疑似掉线), 按中断落定; 已做的在卡上, 再 @ 一次或换一位`,
  unreach: `${CTX_BRIDGE_TIMEOUT_MS / 60_000} 分钟取不到会话 (网关或盯梢掉线), 按中断落定; 已做的在卡上, 再 @ 一次或换一位`,
} as const;
