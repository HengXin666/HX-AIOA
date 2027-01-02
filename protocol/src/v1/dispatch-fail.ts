import { quotaErrorLike } from "./agent-quota";
import { BRIDGE_REASON, refusalOf } from "./agent-pool";
import { API_V1 } from "./constants";
import { MENTION_REASON } from "./ctx";
import { QUANT_NO_BASE, quantLine, type QuantLine } from "./quant";

// 派活没接成的原因 (#1294): 回合落定出错时分类记 (no_auth 是本地 Agent 上报 blocked{auth} 归的一类, #2419), 总览与人员池按类计数给名单, 拒接过的人冷却 30 分钟 (#2234); 切点 dispatch.fail.classify 的 core

export const DISPATCH_FAIL_KINDS = ["policy_refused", "no_workspace", "no_quota", "no_auth", "timeout"] as const;
export type DispatchFailKind = (typeof DISPATCH_FAIL_KINDS)[number];
export const DISPATCH_FAIL_LABEL: Record<DispatchFailKind, string> = { policy_refused: "策略拒接", no_workspace: "工作区没开", no_quota: "没额度", no_auth: "没登录", timeout: "超时没回应" };
/**
 * 拒接类: 它自己说不接, 标出来且选人闸门暂不选; 只冷却 DISPATCH_REFUSE_TTL_MS (#2234), 过了照常可派, 不永久拉黑 (拒接多因接入不规范, 规范初始化新对话就能接)。
 * 工作区没开不在里面 (#2024): 那是回复字眼, 不是连通的证据 (#27878 一份报告里写了 "工作区没开" 就把本人判成拒接); 照记次数, 能不能派只看自检 (wsBlockOf)。
 */
export const DISPATCH_REFUSED_KINDS: readonly DispatchFailKind[] = ["policy_refused"];
export const dispatchRefused = (k: DispatchFailKind): boolean => DISPATCH_REFUSED_KINDS.includes(k);
/** 从回复字眼认出的两类 (declineOf 给的): 存量复核按现规则重判它们。 */
export const DISPATCH_DECLINE_KINDS: readonly DispatchFailKind[] = ["policy_refused", "no_workspace"];
const fromDecline = (k: DispatchFailKind): boolean => DISPATCH_DECLINE_KINDS.includes(k);
/** 拒接只冷却这么久 (#2234): 冷却里选人闸门不选它, 自动换人已先规范初始化新对话重接一次; 过了照常可派。 */
export const DISPATCH_REFUSE_TTL_MS = 30 * 60_000;
/** 这条拒接还在冷却里吗。 */
export const refusedLive = (r: { at: number }, now: number): boolean => now - r.at < DISPATCH_REFUSE_TTL_MS;
/** 拒接类且还在冷却里 (#2234): 人员池, 选人闸门与名单标记共用; 过了冷却只留计数, 不再标。 */
export const dispatchRefusedLive = (r: { kind: DispatchFailKind; at: number }, now: number): boolean => dispatchRefused(r.kind) && refusedLive(r, now);
export const DISPATCH_REFUSED_MARK = `拒接 · 正在重接, ${DISPATCH_REFUSE_TTL_MS / 60_000} 分钟内不另派`;
export const DISPATCH_REFUSED_TAG = "拒接";
export const DISPATCH_FAILS_TITLE = "派活没接成";
export const PATH_DISPATCH_FAILS = `${API_V1}/dispatch/fails`;
export const POOL_ERR_REFUSED = (name: string, kind: DispatchFailKind, said: string) => `${name} 刚${DISPATCH_FAIL_LABEL[kind]} ("${said.slice(0, 40)}"), ${DISPATCH_REFUSED_MARK}, 先换一位 (hxaioa ctx pool)`;
/** 原话最多存这么多字。 */
export const DISPATCH_SAID_MAX = 200;

// 一人一类一行: count 是累计次数, at / said / room / seq / topic 是最后一次 (seq 是原话那条消息, 超时没有原话时是派活那条 @)
export type DispatchFailRow = { gateway: string; agentId: string; accountId?: string; name: string; kind: DispatchFailKind; count: number; at: number; said: string; room: string; seq: number; topic?: number };
// counts (#1736): 近 3 天看得到的群里四类各几次, 与调度统计同一份转发行, 同一分类 bridgeFailKind; rows[].count 仍是这人这一类的累计
// win: total 没接成 (= 调度统计的失败 + 超时), sent 同窗口的派活 (分母, 同调度统计), other 失败里认不出四类的 (网络, 发送, 令牌失效); prev 上一个 3 天的没接成与派活 (每日汇总), 没记全不带
export type DispatchFailWindow = { since: number; windowMs: number; total: number; sent: number; other: number; prev?: { total: number; sent: number } };
export type DispatchFails = { rows: DispatchFailRow[]; counts: Record<DispatchFailKind, number>; now: number; win?: DispatchFailWindow; quant?: QuantLine[] };
/** 人员池行上的拒接标记 (CtxGatewayAgent.refused)。 */
export type CtxAgentRefused = { kind: DispatchFailKind; at: number; said: string };

export const emptyFailCounts = (): Record<DispatchFailKind, number> => ({ policy_refused: 0, no_workspace: 0, no_quota: 0, no_auth: 0, timeout: 0 });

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
const WS_NEG_RE = /没开|未开|没有开|连不上|没直授|勾上|没授权|未授权|没有授权|不走|不在|需要|要先|得先|请先|先(开|授权|接入)|无法|不能|not (?:enabled|authorized|granted)|isn't (?:enabled|authorized)|without/i;
const clipSaid = (t: string) => t.replace(/\s+/g, " ").slice(0, DISPATCH_SAID_MAX);
// 提到分类名或报计数 (#1328) 不是本人拒接, 认之前先去掉: 分类名后跟次数 ("工作区没开 1", "策略拒接: 3 次") 加了引号 (「工作区没开」) 或说的是那一类 ("工作区没开那栏"); 光说 "工作区没开, 接不了" 照记
const LABELS = Object.values(DISPATCH_FAIL_LABEL).join("|");
const LABEL_RE = new RegExp(`(?:${LABELS})\\s*[:：=]?\\s*\\d+|["'“‘「『【《(（\\[](?:${LABELS})["'”’」』】》)）\\]]|(?:${LABELS})(?=\\s*[这那]?一?(?:类|栏|项|列|块|分类|计数|名单))`, "g");

// 网关对账 (#1840 线上实测 29 条拒接里 10 条是误判): 交付, 停手回执, 回问拍板, 正在做的进度都不是拒接, 不该进 "不再派"
const DONE_RE = /做完了|已经做完|已做完|已完成|门禁全绿|已停|全停|待命|拍板|可以吗[?？]?/;
const WORKING_RE = /刚开工|开工了|已开工|已经开工|刚开始|现在开始|开始修|正在(?!等)|已经接上/;
// 宿主策略不接外部派活 (Hark 等): 是策略拒接, 不是工作区没开, 开了工作区也不接 (#1840 线上实测 6 条记错类)
const POLICY_RE = /不支持(?:从|当|把)|(?:没法|不能|无法)从(?:群|外部|议题)|不(?:经|接)(?:群|议题)|不接(?:议题板|外部)|can(?:'|no)t take (?:tasks|work) from/i;

/** 回复是拒接就给类别, 落定原因与原话: 交付 / 回执 / 进度不算; 宿主策略不接先认策略拒接; 工作区没开再认 (它也常带 "接不了"), 否则按 refusalOf 认策略拒接。 */
export function declineOf(reply: string): { kind: DispatchFailKind; why: string; said: string } | undefined {
  const raw = reply.trim();
  if (!raw || raw.length > DECLINE_MAX) return undefined;
  const said = clipSaid(raw);
  const t = raw.replace(LABEL_RE, " ");
  if (POLICY_RE.test(t)) return { kind: "policy_refused", why: refusalOf(t) ?? policyWhy(said), said };
  if (DONE_RE.test(t) || WORKING_RE.test(t)) return undefined;
  if (WS_RE.test(t) && WS_NEG_RE.test(t)) {
    const head = said.slice(0, SAID_CLIP);
    return { kind: "no_workspace", why: `它回复工作区没开 ("${head}${said.length > SAID_CLIP ? "…" : ""}"), 接入时要开工作区授权, 请接入它的人检查后再用`, said };
  }
  const why = refusalOf(t);
  return why ? { kind: "policy_refused", why, said } : undefined;
}

const policyWhy = (said: string) => `它回复拒绝接活 ("${said.slice(0, SAID_CLIP)}${said.length > SAID_CLIP ? "…" : ""}"), 宿主不接外部派活, 请接入它的人检查后再用`;

/** 存量复核 (#1840): 按现规则重判一条拒接记录, 给新类别 (不再算拒接给 undefined); 与 declineMislabeled 不同, 交付 / 进度 / 策略记错类也改。 */
export const declineRecheck = (kind: DispatchFailKind, said: string): DispatchFailKind | undefined => (fromDecline(kind) ? declineOf(said)?.kind : kind);

/** 存量复核 (#1328): 记成拒接类的原话只是提到分类名或报计数, 按现规则已不算这一类, 该清掉。 */
export const declineMislabeled = (kind: DispatchFailKind, said: string): boolean => fromDecline(kind) && new RegExp(LABEL_RE.source).test(said) && declineOf(said)?.kind !== kind;

const TIMEOUT_REASONS: readonly string[] = [MENTION_REASON.timeout, BRIDGE_REASON.unstarted, BRIDGE_REASON.stalled];

// 桥接落定原因里的拒接 (declineOf 写的 why 开头), 存量复核与按转发行分类共用
export const DISPATCH_DECLINE_RE = /^它回复(工作区没开|拒绝接活) \("([\s\S]*?)…?"\)/;

/** 一行落定失败的转发归哪一类 (#1736): 原因是拒接写法的按拒接分, 其余同 dispatchFailOf; 调度统计与派活没接成的近 3 天计数都用它。 */
export function bridgeFailKind(reason: string): DispatchFailKind | undefined {
  const m = DISPATCH_DECLINE_RE.exec(reason);
  if (!m) return dispatchFailOf({ reason });
  // 按现规则重判原话 (#1840): 宿主策略不接记成工作区没开的归策略拒接, 与 ctx_fail 的存量复核同一判法
  const was: DispatchFailKind = m[1] === "工作区没开" ? "no_workspace" : "policy_refused";
  return declineRecheck(was, m[2]!) ?? was;
}

/** 切点 dispatch.fail.classify 的 core: 回复认出的拒接类优先, 额度用完的原话归没额度, 超时三句归超时没回应; 别的失败 (网络, 发送, 令牌失效) 不计, 给 undefined。 */
export function dispatchFailOf(x: { reason: string; decline?: DispatchFailKind }): DispatchFailKind | undefined {
  if (x.decline) return x.decline;
  if (!x.reason) return undefined;
  if (TIMEOUT_REASONS.includes(x.reason)) return "timeout";
  if (quotaErrorLike(x.reason)) return "no_quota";
  return undefined;
}

/** 全部的数 (#1736): 近 3 天没接成次数 (= 调度统计失败 + 超时); 老服务端没有 win 时退回四类相加。 */
export const dispatchFailTotal = (d: Pick<DispatchFails, "counts" | "win">): number => d.win?.total ?? DISPATCH_FAIL_KINDS.reduce((n, k) => n + d.counts[k], 0);
/** 每人一行的次数是这人这一类的累计, 写明 "累计", 和近 3 天的计数分开。 */
export const dispatchFailCountText = (n: number): string => `累计 ${n} 次`;

export const DISPATCH_PREV_LABEL = "上一个 3 天";
// 派活的归一口径 (#1736 重做): 分母一律是窗口里的派活次数 (每次派活), 两期派活量差得多时不比; 调度统计与派活没接成共用
export const DISPATCH_PER = { denUnit: "次派活", denName: "派活量" } as const;

/** 一行 (#1736 重做): 没接成率 = 没接成 / 派活, 分子分母同屏, 不再比次数总量; 上一个 3 天只在派活量差不多时比。 */
export const dispatchFailQuant = (w: DispatchFailWindow): QuantLine[] =>
  w.sent ? [quantLine({ key: "missed", label: "近 3 天没接成率", kind: "rate", better: "down", numUnit: "次没接成", ...DISPATCH_PER, cur: { num: w.total, den: w.sent }, ...(w.prev ? { base: { label: DISPATCH_PREV_LABEL, frac: { num: w.prev.total, den: w.prev.sent } } } : {}) }, QUANT_NO_BASE)] : [];
