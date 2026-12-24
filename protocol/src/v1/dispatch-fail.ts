import { quotaErrorLike } from "./agent-quota";
import { BRIDGE_REASON, refusalOf } from "./agent-pool";
import { API_V1 } from "./constants";
import { MENTION_REASON } from "./ctx";

// 派活没接成的原因 (#1294): 回合落定出错时分四类记, 总览与人员池按类计数给名单, 拒接过的人不再派; 切点 dispatch.fail.classify 的 core

export const DISPATCH_FAIL_KINDS = ["policy_refused", "no_workspace", "no_quota", "timeout"] as const;
export type DispatchFailKind = (typeof DISPATCH_FAIL_KINDS)[number];
export const DISPATCH_FAIL_LABEL: Record<DispatchFailKind, string> = { policy_refused: "策略拒接", no_workspace: "工作区没开", no_quota: "没额度", timeout: "超时没回应" };
/** 拒接类: 它自己说不接, 标出来且选人闸门不再选, 不随令牌过期解除。 */
export const DISPATCH_REFUSED_KINDS: readonly DispatchFailKind[] = ["policy_refused", "no_workspace"];
export const dispatchRefused = (k: DispatchFailKind): boolean => DISPATCH_REFUSED_KINDS.includes(k);
export const DISPATCH_REFUSED_MARK = "已拒接 · 不再派";
export const DISPATCH_REFUSED_TAG = "拒接";
export const DISPATCH_FAILS_TITLE = "派活没接成";
export const PATH_DISPATCH_FAILS = `${API_V1}/dispatch/fails`;
export const POOL_ERR_REFUSED = (name: string, kind: DispatchFailKind, said: string) => `${name} 之前${DISPATCH_FAIL_LABEL[kind]} ("${said.slice(0, 40)}"), ${DISPATCH_REFUSED_MARK}, 换一位 (hxaioa ctx pool)`;
/** 原话最多存这么多字。 */
export const DISPATCH_SAID_MAX = 200;

// 一人一类一行: count 是累计次数, at / said / room / seq / topic 是最后一次 (seq 是原话那条消息, 超时没有原话时是派活那条 @)
export type DispatchFailRow = { gateway: string; agentId: string; accountId?: string; name: string; kind: DispatchFailKind; count: number; at: number; said: string; room: string; seq: number; topic?: number };
export type DispatchFails = { rows: DispatchFailRow[]; counts: Record<DispatchFailKind, number>; now: number };
/** 人员池行上的拒接标记 (CtxGatewayAgent.refused)。 */
export type CtxAgentRefused = { kind: DispatchFailKind; at: number; said: string };

export const emptyFailCounts = (): Record<DispatchFailKind, number> => ({ policy_refused: 0, no_workspace: 0, no_quota: 0, timeout: 0 });

/** 每类累计次数。 */
export function dispatchFailCounts(rows: readonly Pick<DispatchFailRow, "kind" | "count">[]): Record<DispatchFailKind, number> {
  const out = emptyFailCounts();
  for (const r of rows) out[r.kind] += r.count;
  return out;
}

const DECLINE_MAX = 400;
const SAID_CLIP = 60;
// 不走工作区授权: 短回复里提工作区 / workspace, 且带否定或 "要先" 的口气
const WS_RE = /工作区|workspace/i;
const WS_NEG_RE = /没开|未开|没有开|没授权|未授权|没有授权|不走|不在|需要|要先|得先|请先|先(开|授权|接入)|无法|不能|not (?:enabled|authorized|granted)|isn't (?:enabled|authorized)|without/i;
const clipSaid = (t: string) => t.replace(/\s+/g, " ").slice(0, DISPATCH_SAID_MAX);
// 提到分类名或报计数 (#1328) 不是本人拒接, 认之前先去掉: 分类名后跟次数 ("工作区没开 1", "策略拒接: 3 次") 加了引号 (「工作区没开」) 或说的是那一类 ("工作区没开那栏"); 光说 "工作区没开, 接不了" 照记
const LABELS = Object.values(DISPATCH_FAIL_LABEL).join("|");
const LABEL_RE = new RegExp(`(?:${LABELS})\\s*[:：=]?\\s*\\d+|["'“‘「『【《(（\\[](?:${LABELS})["'”’」』】》)）\\]]|(?:${LABELS})(?=\\s*[这那]?一?(?:类|栏|项|列|块|分类|计数|名单))`, "g");

/** 回复是拒接就给类别, 落定原因与原话; 工作区没开先认 (它也常带 "接不了"), 否则按 refusalOf 认策略拒接。 */
export function declineOf(reply: string): { kind: DispatchFailKind; why: string; said: string } | undefined {
  const raw = reply.trim();
  if (!raw || raw.length > DECLINE_MAX) return undefined;
  const said = clipSaid(raw);
  const t = raw.replace(LABEL_RE, " ");
  if (WS_RE.test(t) && WS_NEG_RE.test(t)) {
    const head = said.slice(0, SAID_CLIP);
    return { kind: "no_workspace", why: `它回复工作区没开 ("${head}${said.length > SAID_CLIP ? "…" : ""}"), 接入时要开工作区授权, 请接入它的人检查后再用`, said };
  }
  const why = refusalOf(t);
  return why ? { kind: "policy_refused", why, said } : undefined;
}

/** 存量复核 (#1328): 记成拒接类的原话只是提到分类名或报计数, 按现规则已不算这一类, 该清掉。 */
export const declineMislabeled = (kind: DispatchFailKind, said: string): boolean => dispatchRefused(kind) && new RegExp(LABEL_RE.source).test(said) && declineOf(said)?.kind !== kind;

const TIMEOUT_REASONS: readonly string[] = [MENTION_REASON.timeout, BRIDGE_REASON.unstarted, BRIDGE_REASON.stalled];

/** 切点 dispatch.fail.classify 的 core: 回复认出的拒接类优先, 额度用完的原话归没额度, 超时三句归超时没回应; 别的失败 (网络, 发送, 令牌失效) 不计, 给 undefined。 */
export function dispatchFailOf(x: { reason: string; decline?: DispatchFailKind }): DispatchFailKind | undefined {
  if (x.decline) return x.decline;
  if (!x.reason) return undefined;
  if (TIMEOUT_REASONS.includes(x.reason)) return "timeout";
  if (quotaErrorLike(x.reason)) return "no_quota";
  return undefined;
}
