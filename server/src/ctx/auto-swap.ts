import { AGENT_KIND_CAPS, AUTO_SWAP_MAX, ctxMention, BRIDGE_REASON, CTX_AGENT_NAME_RE, SWAP_ATTEMPT, SWAP_DECLINE_WHY, SWAP_NONE, SWAP_WS_WHY, swapReinitNote, swapReinitTail, bridgeJoinLate, dispatchFailCore, swapCandidates, swapDoneTail, swapHandedNote, swapNoneTail, swapPassTail, swapReinitFirst, swapReinitWs, type CtxAgentBridge, type CtxDispatchBridgeReq, type CtxGrant, type CtxGrantSwap } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { senderUid } from "../bots";
import type { Core } from "../core";
import { eventText } from "../event-text";
import { agentsCore, bridgeCore, serviceOf, storedBase } from "./dispatch";
import { passGate } from "./dispatch-gate";
import { forwardMention, revokeGrant } from "./grant-points";
import { topicWaitOf } from "./idle-watch";
import { liveBridges, topicHeldUsable, type Live, wsLanded } from "./pool";
import { systemLine } from "./quota-watch";
import type { Bridge } from "./store";
import { homeTopic, topicReachStrict } from "./topic-scope";
import { handoverGrant } from "./workspaces";
import { reconnect } from "./reconnect";
import { localSwapShadow } from "./local-swap";

// 没开工自动换人 (#1853): 回合落定为没开工 / 开工后没动静, 或接入说明送达后过了报到时限没报到时, 按 ctx swap 同一套候选经切点 agent.dispatch.fail 选接手的,
// 给它在同一群 / 议题开桥接, 收回原令牌, 它报到时把原派活那条转给它; 换没换成都写进原转发记录的原因与群里一行系统提示
const DISPATCH = "dispatch";
// 失败或送达超过这么久的不再自动换: 那件活多半已有人接手或过时
export const AUTO_SWAP_WINDOW_MS = 12 * 3600_000;
// 没换成的过这么久再试: 比对账间隔 (30 分钟) 略短, 每轮对账都再试一次 (期间可能有人空出来); 系统行只在结果变了才发
export const AUTO_SWAP_RETRY_MS = 25 * 60_000;
// 一轮里开桥接失败就换下一个候选, 最多试这么多个
const SWAP_TRIES = 3;
const ERR_CLIP = 80;
// 接手名: 角色段最长字数, 账号记号几位, 原名没有角色段时的角色
const ROLE_MAX = 20;
const HAND_TAIL = 4;
const HAND_ROLE = "云Agent";
// #1853: 同议题有这些状态的别人就把原活转给它, 不开新桥接 (空闲优先)
const PASS_TO = ["idle", "working"] as const;
const UNSTARTED: readonly string[] = [BRIDGE_REASON.unstarted, BRIDGE_REASON.stalled];
const JOIN_WHY = "接入说明送达后没报到";
type G = CtxGrant & CtxGrantSwap;
type Room = Extract<CtxGrant["scope"], { kind: "room" }>;
// decline (#2234): 回合回复认出拒接 / 工作区未装, 先同一 Agent 规范初始化新对话重接一次, 重接过的再拒接才换人
export type SwapDue = { g: G; why: string; seq?: number; decline?: true };

// 新桥接的接入说明要服务地址: 只在内存记最近一次外接令牌请求的地址, 回收后第一次请求前不换 (对账下一轮再试)
// 服务地址: 外接令牌请求只改内存 (读路径不碰库); 内存没有 (DO 回收后) 读开桥接时记进库的那份 (dispatch keepBase, #1853)
let base: URL | null = null;
export const noteBase = (url: URL): void => void (base = new URL(url.origin));
function baseOf(core: Core): URL | null {
  if (base) return base;
  const v = storedBase(core.ctx.store.sql);
  return v ? (base = new URL(v)) : null;
}
const swapping = new Set<string>();
const idOf = (a: { gateway: string; agentId: string }) => `${a.gateway}/${a.agentId}`;

/** 一把桥接令牌该不该自动换: 没报到超时, 没开工 / 没动静, 拒接, 报到后工作区自检没过的异常, 还在时间窗里, 上次没换成已过重试间隔。 */
export function swapDue(g: G, b: CtxAgentBridge, last: Bridge | null, now: number): SwapDue | null {
  if (g.autoSwap && now - g.autoSwap.at < AUTO_SWAP_RETRY_MS) return null;
  if (bridgeJoinLate(b)) return now - (g.delivered ?? 0) < AUTO_SWAP_WINDOW_MS ? { g, why: JOIN_WHY, ...(last ? { seq: last.seq } : {}) } : null;
  const fresh = !!last && now - (last.done || last.at) < AUTO_SWAP_WINDOW_MS;
  // 拒接 / 报到后工作区自检没过 (#2234, #2352, 判据 swapReinitFirst 与 CLI ctx swap 同一份): 先规范初始化重接; 自检没过的时间窗按最近活动算
  if (swapReinitFirst(b)) {
    const ws = swapReinitWs(b);
    return (ws ? now - b.lastActive < AUTO_SWAP_WINDOW_MS : fresh) ? { g, why: ws ? SWAP_WS_WHY : SWAP_DECLINE_WHY, ...(last ? { seq: last.seq } : {}), decline: true } : null;
  }
  const why = b.state === "error" ? UNSTARTED.find((r) => b.reason?.startsWith(r)) : undefined;
  return why && fresh ? { g, why, seq: last!.seq } : null;
}

/** 落定或换人的结果写下来: 原转发记录 (异常的那条) 原因接上结果; 没换成记在令牌上 (到时再试, 人员池原因带上); 结果变了才在群里说一行。 */
async function note(core: Core, d: SwapDue, tail: string, swapped: boolean, now: number): Promise<void> {
  const row = d.seq ? core.ctx.store.bridgeOf(d.g.id, d.seq) : null;
  // 每轮重试只留最新一次结果, 不往原因后面越接越长
  const head = row?.reason.split(`; ${swapNoneTail("")}`)[0];
  if (row?.state === "failed" && head !== undefined && !row.reason.endsWith(tail)) core.ctx.store.bridge({ ...row, reason: `${head}; ${tail}` });
  const same = d.g.autoSwap?.why === tail;
  const cur = swapped ? null : core.ctx.store.grant(d.g.id);
  if (cur) core.ctx.store.update({ ...cur, autoSwap: { at: now, why: tail } } as G);
  if (!same) await systemLine(core, (d.g.scope as Room).channel, `${d.g.name} ${d.why}; ${tail}`, homeTopic(topicReachStrict(core, d.g), d.g));
}

async function swapOnce(core: Core, d: SwapDue, now: number): Promise<string | undefined> {
  const { g } = d;
  const t = g.target!;
  const s = g.scope as Room;
  const n = (g.handover?.n ?? 0) + 1;
  const seq = d.seq ?? g.handover?.seq ?? 0;
  if (n > AUTO_SWAP_MAX) return void (await note(core, d, swapNoneTail(SWAP_NONE.spent), false, now));
  const by: CtxGrant = { ...g, perms: g.perms.includes(DISPATCH) ? g.perms : [...g.perms, DISPATCH] };
  // 急停 (#2424): 拦下就不换, 下一轮对账再看; 提示由急停门留在群里
  if (await passGate(core, { uid: g.uid, exit: "auto.swap", by: ctxMention(g.id), room: s.channel, ...(s.topic ? { topic: s.topic } : {}), to: g.name })) return undefined;
  // #2234: 拒接 / 工作区未装先规范初始化新对话重接同一 Agent (一次); 没接成或重接过的往下换人
  if (d.decline && !g.handover?.reinit) {
    const again = await reinit(core, d, by, { seq, from: g.name, n, reinit: true }, now);
    if (again) return again;
  }
  // #1929: 议题里的人也要额度可派才转给它, 同派活 auto
  const mate = await topicHeldUsable(core, by, () => serviceOf(core, by), { room: s.channel, ...(s.topic ? { topic: s.topic } : {}), gateway: t.gateway, agentId: t.agentId, ...(g.workspace ? { workspace: true } : {}) }, now, PASS_TO);
  if (mate) return passOn(core, d, mate, seq, now);
  const at = baseOf(core);
  if (!at) return void console.warn(`自动换人跳过 ${g.name}: ${SWAP_NONE.base}`);
  const { agents } = await aop.run(core, "ctx.dispatch.agents", { grant: by, quota: true }, agentsCore(core));
  const bridged = new Set(liveBridges(core, g.uid, now).map((x) => idOf(x.g.target!)));
  let candidates = swapCandidates(agents, t, bridged);
  const had = candidates.length;
  const tried: string[] = [];
  for (let i = 0; i < SWAP_TRIES; i++) {
    const out = await aop.run(core, "agent.dispatch.fail", { agent: { gateway: t.gateway, agentId: t.agentId, name: g.name }, cause: "unconfirmed", attempt: SWAP_ATTEMPT, candidates }, async (x) => dispatchFailCore(x));
    const pick = out.to && !out.skip ? agents.find((a) => idOf(a) === out.to) : undefined;
    if (!pick) break;
    const name = handName(pick, g.name);
    const req: CtxDispatchBridgeReq = { gateway: pick.gateway, agentId: pick.agentId, room: s.channel, ...(s.topic ? { topic: s.topic } : {}), name, ...(g.workspace ? { workspace: true } : {}), auto: true };
    const made = await core.ctx.store
      .batchGrants(() => aop.run(core, "ctx.dispatch.bridge", { grant: by, req }, bridgeCore(core, at)))
      .then((x) => wsLanded(core, req, x))
      .catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    // 开桥接时撞上议题里待报到的别人 (#1853 复用), 记给它, 它报到时转原活
    if (typeof made !== "string") return done(core, d, made.grant.id, { seq, from: g.name, n }, made.reused?.name ?? pick.name, now);
    tried.push(`${pick.name} (${made.slice(0, ERR_CLIP)})`);
    candidates = candidates.filter((c) => c.id !== idOf(pick));
  }
  const none = tried.length ? `试了 ${tried.join("; ")} 都没接成` : had ? SWAP_NONE.skip : SWAP_NONE.candidate;
  return void (await note(core, d, swapNoneTail(none), false, now));
}

/** 规范初始化重接 (#2234): 走取消重开 (收回旧令牌, 同一网关 Agent 按原范围带工作区新接, 接入说明直送新对话), 新令牌记下原活, 报到时转给它; 没接成给 undefined。 */
async function reinit(core: Core, d: SwapDue, by: CtxGrant, handover: NonNullable<CtxGrantSwap["handover"]>, now: number): Promise<string | undefined> {
  const at = baseOf(core);
  if (!at) return undefined;
  try {
    const out = await reconnect(core, at, by, d.g);
    const to = core.ctx.store.grant(out.grant.id) ?? out.grant;
    core.ctx.store.update({ ...to, handover } as G);
    await note(core, d, swapReinitTail(d.g.name), true, now);
    return d.g.name;
  } catch (e) {
    console.warn(`规范初始化重接 ${d.g.name} 没成, 换人:`, e);
    return undefined;
  }
}

// 账号短记号: agentId 的 djb2 取 36 进制末几位 (agentId 尾部常是同一个域名, 直接截尾会撞)
const tagOf = (id: string): string => [...id].reduce((h, c) => (h * 33 + c.charCodeAt(0)) >>> 0, 5381).toString(36).slice(-HAND_TAIL);

/** 接手人在群里的名字: 它自己的名字合规就用; 否则 "原名角色-接手<账号尾>" (#1853 线上沿用原名撞了 "群里已有同名", 原令牌换成前还在)。 */
export function handName(pick: { name: string; agentId: string }, from: string): string {
  if (CTX_AGENT_NAME_RE.test(pick.name)) return pick.name;
  const role = from.split("-")[0]!.slice(0, ROLE_MAX) || HAND_ROLE;
  return `${role}-接手${tagOf(pick.agentId)}`;
}

/** 接手的桥接开成了: 记下它接手的那件活, 收回原令牌, 写结果。 */
async function done(core: Core, d: SwapDue, id: string, handover: NonNullable<CtxGrantSwap["handover"]>, name: string, now: number): Promise<string> {
  const to = core.ctx.store.grant(id);
  if (to) core.ctx.store.update({ ...to, handover } as G);
  // #1899: 原令牌上补授过的工作区跟到接手的新令牌, 不只剩群映射里的
  await revokeGrant(core, d.g, "handover");
  await handoverGrant(core, { from: d.g, ...(to ? { to: core.ctx.store.grant(id) ?? to } : {}) });
  await note(core, d, swapDoneTail(name), true, now);
  return name;
}

/** 同议题已有空闲 / 在干的别人 (#1853): 原派活那条转给它 (同 handOver 的标注), 收回原令牌, 写结果; 不开新桥接。 */
async function passOn(core: Core, d: SwapDue, mate: Live, seq: number, now: number): Promise<string> {
  const ev = seq ? await core.store.bySeq(seq) : null;
  if (ev && !ev.deleted) await forwardMention(core, { grant: mate.g, channel: mate.b.room, seq, by: senderUid(core, ev) ?? "", text: `${eventText(ev)}\n${swapHandedNote(d.g.name)}` }).catch((e: unknown) => console.warn("转给议题里的接入失败:", e));
  await revokeGrant(core, d.g, "revoke");
  await note(core, d, swapPassTail(mate.b.name, mate.b.state === "working"), true, now);
  return mate.b.name;
}

/** 自动换一把: 同一把同时只换一次 (落定与对账撞上时), 换成了原令牌已收回, 再来就找不到它; 出错只记日志。返回接手的名字。 */
export async function autoSwap(core: Core, d: SwapDue, now = Date.now()): Promise<string | undefined> {
  const g = d.g;
  if (swapping.has(g.id) || !AGENT_KIND_CAPS[g.kind].bridged || !g.target || g.scope.kind !== "room" || g.expires <= now) return undefined;
  swapping.add(g.id);
  try {
    return await swapOnce(core, d, now);
  } catch (e) {
    console.warn("自动换人失败:", e);
    return undefined;
  } finally {
    swapping.delete(g.id);
  }
}

/** 回合落定认出拒接 / 工作区未装 (#2234) 马上二次调度, 不等半小时对账; 等主人评审 / 本人动作的议题不动。 */
export async function swapDeclined(core: Core, b: Pick<Bridge, "gid" | "seq">): Promise<string | undefined> {
  const g = core.ctx.store.grant(b.gid) as G | null;
  if (!g || (g.scope.kind === "room" && topicWaitOf(core, g.scope.topic))) return undefined;
  return autoSwap(core, { g, why: SWAP_DECLINE_WHY, seq: b.seq, decline: true });
}

/** 盯梢判没开工 / 开工后没动静落定后马上换 (b 是那条转发记录)。 */
export async function swapUnstarted(core: Core, b: Pick<Bridge, "gid" | "seq">, why: string): Promise<string | undefined> {
  const g = core.ctx.store.grant(b.gid) as G | null;
  // 卡上写明等主人评审 / 本人动作的议题不换人 (#27783)
  if (!g || (g.scope.kind === "room" && topicWaitOf(core, g.scope.topic))) return undefined;
  return autoSwap(core, { g, why, seq: b.seq });
}

/** 半小时对账时: 颁发人名下该换的桥接 (送达后没报到超时, 没开工, 拒接, 工作区不通的异常) 逐个换; hold 为真的议题 (等主人评审 / 本人动作, #27783) 不换但写明原因; 返回换成了几个。 */
export async function swapLate(core: Core, uid: string, now = Date.now(), hold: (topic?: number) => boolean = () => false): Promise<number> {
  let n = 0;
  for (const x of liveBridges(core, uid, now)) {
    const d = swapDue(x.g as G, x.b, x.last, now);
    if (!d) continue;
    // #2352: 跳过也写原因 (桥接状态与人员池看得到为什么没换), 结果没变不再在群里说
    if (hold(x.b.topic)) await note(core, d, swapNoneTail(SWAP_NONE.hold), false, now);
    else if (await autoSwap(core, d, now)) n++;
  }
  // 本地令牌 (#2419): 影子期只记本该换, 不计入换成数
  await localSwapShadow(core, uid, now).catch((e: unknown) => console.warn("本地 Agent 影子换人判定失败:", e));
  return n;
}

/** 接手的第一次报到: 把原派活那条原样转给它, 只加一句事实标注 (桥接只传信息, AGENTS.md 4.9)。 */
export async function handOver(core: Core, g: G): Promise<void> {
  const h = g.handover;
  if (!h?.seq || g.scope.kind !== "room") return;
  const ev = await core.store.bySeq(h.seq);
  if (!ev || ev.deleted) return;
  await forwardMention(core, { grant: g, channel: g.scope.channel, seq: h.seq, by: senderUid(core, ev) ?? "", text: `${eventText(ev)}\n${h.reinit ? swapReinitNote(h.from) : swapHandedNote(h.from)}` }).catch((e: unknown) => console.warn("接手的报到后转派原活失败:", e));
}
