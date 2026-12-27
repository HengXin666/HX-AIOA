import {
  CAP_AGENT_GATEWAY,
  HANDOFF_PARTS,
  QUOTA_LOW_PERCENT,
  QUOTA_OUT_PERCENT,
  agentGroupKey,
  handoffBlank,
  quotaHandedNote,
  quotaErrorLike,
  quotaLowText,
  quotaPick,
  quotaReading,
  quotaStuckText,
  quotaSwitchText,
  quotaTaskLine,
  type CloudAccountQuota,
  type CtxGrant,
  type CtxHandoff,
  type CtxHandoffPatch,
  type EventData,
  type QuotaCandidate,
  type QuotaCause,
  type QuotaReading,
  type SourceRef,
} from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { senderUid } from "../bots";
import { cachedAccountQuota } from "../cloud-agent/account-ops";
import { markQuotaOut } from "./quota-out";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import { capOn } from "../plugins/caps";
import type { Core } from "../core";
import { eventText } from "../event-text";
import { ctxRooms } from "./access";
import { type GrantPoints, forwardMention } from "./grant-points";
import { aop } from "../aop/run";
import { agentsTouch } from "./agents-touch";
import { handoffNow, saveCore } from "./register";
import { homeTopic, topicReachStrict } from "./topic-scope";

// 云 Agent 额度预警与同组切换 (#894, #877 第 2 期): 额度读数 (右栏 / 调度列额度时取到的) 与回合失败都过这里, 在群里发一行系统提示
const STATE_KEY = "quota:";
const SOURCE: SourceRef = { id: "system:quota", name: "额度提醒", icon: "gauge" };
// 候选的读数旧过这么久就再查一次 (查不到用旧的)
const STALE_MS = 10 * 60_000;
const FULL = 100;

type P<K extends keyof GrantPoints> = GrantPoints[K];
// 每把令牌的越线状态: low 已预警, out 已按用完处理; 回到线下清掉, 下次越线再说 (只在状态变化时写一行)
type State = { low?: boolean; out?: boolean };
// 账号最近一次的剩余百分比: 换人时比谁剩得多; 全站一个 Hub DO, 放内存够用, 换实例后等下一次读数或现查
const lastLeft = new Map<string, { left: number; at: number }>();
const acctKey = (uid: string, gateway: string, accountId: string) => `${uid}\n${gateway}\n${accountId}`;
const roomOf = (g: CtxGrant): string | undefined => (g.scope.kind === "room" ? g.scope.channel : undefined);

// 越线状态只在内存 (#1360, 原来借核心 agent_memory 每次变化写一行): 回收后第一次要用时恢复, 用完看网关分组 (已在 额度用完 下), 预警与用完看 24 小时内这把令牌最近一条额度系统行
const states = new Map<string, State>();
const RECOVER_MS = 24 * 60 * 60_000;
// 额度系统行的去重键前缀 (#1495): 恢复走 ev_dedupe 索引只取这把令牌的几行, 不再扫群里最近 100 条
const lineKey = (gid: string) => `q:${gid}:`;

/** 回收后恢复一把令牌的越线状态: 它最近的额度系统行 (记着 low/out), 网关上已在 额度用完 分组的算用完; 都没有就是没越过线。 */
async function recover(core: Core, g: CtxGrant, now: number, outGroup: boolean): Promise<State> {
  const last = (await core.store.byDedupePrefix(`${SOURCE.id}|${lineKey(g.id)}`)).at(-1);
  const kind = last?.kind === "event" && now - last.ts <= RECOVER_MS ? last.data.quota?.kind : undefined;
  if (outGroup || kind === "out") return { low: true, out: true };
  return kind ? { low: true } : {};
}

// 读数落在哪一档 (线下, 预警, 用完): 档没变且这把令牌的状态还在内存就不用再判 (#1495)
const band = (percent: number) => (percent >= QUOTA_OUT_PERCENT ? 2 : percent >= QUOTA_LOW_PERCENT ? 1 : 0);

async function stateOf(core: Core, g: CtxGrant, now: number, outGroup = false): Promise<State> {
  const s = states.get(g.id) ?? await recover(core, g, now, outGroup);
  states.set(g.id, s);
  agentsTouch();
  return s;
}

function setState(g: CtxGrant, s: State): void {
  states.set(g.id, s.low || s.out ? s : {});
  agentsTouch();
}

/** 人员池镜像 (#1803): 这把令牌的越线状态在不在内存; 颁发人各账号上次读数剩余。 */
export const quotaStateKnown = (gid: string): boolean => states.has(gid);
export const lastLeftOf = (uid: string): { gateway: string; accountId: string; left: number }[] =>
  [...lastLeft].flatMap(([k, v]) => {
    const [u, gateway, accountId] = k.split("\n");
    return u === uid ? [{ gateway: gateway!, accountId: accountId!, left: v.left }] : [];
  });

/** 群里一行系统提示 (两端居中灰字); 响不响铃不写死, 照常走规则引擎与推送切点; 议题范围的令牌说在它的议题里。 */
export async function systemLine(core: Core, room: string, text: string, topic?: number, quota?: EventData["quota"]): Promise<void> {
  const input = messageInput({ text });
  if (typeof input === "string" || input.kind !== "event") return;
  (input.data as EventData).systemLine = true;
  if (quota) {
    (input.data as EventData).quota = quota;
    input.dedupeKey = `${lineKey(quota.gid)}${Date.now()}`;
  }
  input.channel = room;
  if (topic) input.topic = topic;
  await core.pipeline.fromInput(input, { source: SOURCE, sourceInfo: null });
}

const topicOf = (core: Core, g: CtxGrant) => homeTopic(topicReachStrict(core, g), g);

/** agent.quota.low 的 core: "<名字> 的<项>已用 N%, 快用完了" (协议 quotaLowText)。 */
export const lowCore = async ({ grant, meter, percent }: P<"agent.quota.low">["in"]): Promise<P<"agent.quota.low">["out"]> => ({ text: quotaLowText(grant.name, meter.label, percent) });

/** agent.quota.switch 的 core: 失败原因不像额度用完就不管; 否则切给同组剩得最多的, 没有就说卡点。 */
export const switchCore = async ({ grant, cause, task, candidates }: P<"agent.quota.switch">["in"]): Promise<P<"agent.quota.switch">["out"]> => {
  if (cause.kind === "error" && !quotaErrorLike(cause.error)) return { skip: true };
  const to = quotaPick(candidates);
  return to ? { to: to.id, text: quotaSwitchText(grant.name, to.name) } : { text: quotaStuckText(grant.name, task) };
};

/** 候选的剩余百分比: 读数旧了或没有时 (fresh 为真) 经颁发人的网关现查一次, 查不到用旧的。 */
async function leftOf(core: Core, g: CtxGrant, now: number, fresh: boolean): Promise<number | undefined> {
  const t = g.target;
  if (!t?.accountId) return undefined;
  const key = acctKey(g.uid, t.gateway, t.accountId);
  const hit = lastLeft.get(key);
  if ((hit && now - hit.at < STALE_MS) || !fresh) return hit?.left;
  const hub = capOn<CloudAgentHub>(core, CAP_AGENT_GATEWAY, g.uid);
  if (!hub) return hit?.left;
  const svc = hub.of(g.uid);
  const q = await cachedAccountQuota(svc, t.gateway, t.accountId).then((r) => r.q, () => undefined);
  const r = quotaReading(q);
  if (!r) return hit?.left;
  lastLeft.set(key, { left: FULL - r.percent, at: now });
  agentsTouch();
  return FULL - r.percent;
}

/** 同组 (分组一致) 同颁发人, 看得到这个群的别的 Agent 与它剩的百分比; 读不出的不列。 */
async function candidatesOf(core: Core, g: CtxGrant, room: string, now: number, fresh: boolean): Promise<QuotaCandidate[]> {
  if (!g.group) return [];
  const key = agentGroupKey(g.group);
  const peers = core.ctx.store.live(now).filter((x) => x.id !== g.id && x.uid === g.uid && x.group && agentGroupKey(x.group) === key && x.target?.accountId);
  const inRoom = peers.filter((x) => (x.scope.kind === "room" ? x.scope.channel === room : ctxRooms(core, x).includes(room)));
  const out = await Promise.all(inRoom.map(async (x) => ({ id: x.id, name: x.name, left: await leftOf(core, x, now, fresh) })));
  return out.filter((c): c is QuotaCandidate => c.left !== undefined);
}

/** 交接包带给接手的: 只填它那边空着的段, 不盖它自己的; 超长等存不进就算了。 */
async function carry(core: Core, from: CtxHandoff | null, to: CtxGrant, now: number): Promise<void> {
  if (!from || handoffBlank(from)) return;
  const mine = await handoffNow(core, to);
  const patch: CtxHandoffPatch = {};
  for (const p of HANDOFF_PARTS) if (from[p].trim() && !mine?.[p].trim()) patch[p] = from[p];
  if (!Object.keys(patch).length) return;
  await aop.run(core, "agent.handoff.save", { grant: to, patch, now }, saveCore(core)).catch((e: unknown) => console.warn("交接包带给接手的失败:", e));
}

// 用完那一刻卡住的一条 @ (回合失败时才有)
type Stuck = { seq: number; by: string; text: string };

/** 用完: 经 agent.quota.switch 定接手的与那一行; 交接包存服务端 (没写进度时记下卡点), 有接手的就带上交接包并把卡住的那条转给它。 */
async function exhausted(core: Core, g: CtxGrant, room: string, cause: QuotaCause, stuck: Stuck | undefined, now: number): Promise<void> {
  const handoff = await handoffNow(core, g);
  const task = quotaTaskLine(stuck?.text ?? handoff?.progress ?? "");
  // 不像额度用完的失败只用记下的读数, 不为它现查网关
  const candidates = await candidatesOf(core, g, room, now, cause.kind === "reading" || quotaErrorLike(cause.error));
  const out = await aop.run(core, "agent.quota.switch", { grant: g, room, cause, task, candidates }, switchCore).catch((e: unknown) => (console.warn("切点 agent.quota.switch 出错:", e), { skip: true }) as P<"agent.quota.switch">["out"]);
  if (out.skip) return;
  setState(g, { low: true, out: true });
  // 交接包存服务端: 没写进度时记下卡点, 其余段不动
  const saved = !handoff?.progress.trim() ? (await aop.run(core, "agent.handoff.save", { grant: g, patch: { progress: `额度用完时卡在: ${task}` }, now }, saveCore(core))).handoff : handoff;
  const to = out.to ? core.ctx.store.grant(out.to) : null;
  const ok = !!to && to.uid === g.uid && to.expires > now;
  if (out.text) await systemLine(core, room, out.text, topicOf(core, g), { gid: g.id, kind: "out" });
  if (!ok) return;
  await carry(core, saved, to!, now);
  // 卡住的那条原样转给接手的, 只加一句事实标注 (桥接只传信息, AGENTS.md 4.9)
  if (stuck) await forwardMention(core, { grant: to!, channel: room, seq: stuck.seq, by: stuck.by, text: `${stuck.text}\n${quotaHandedNote(g.name)}` });
}

async function onReading(core: Core, g: CtxGrant, r: QuotaReading, now: number, outGroup: boolean): Promise<void> {
  const room = roomOf(g)!;
  // 线下不用知道之前的状态 (不读群, 不恢复), 直接清掉
  if (r.percent < QUOTA_LOW_PERCENT) return setState(g, {});
  const s = await stateOf(core, g, now, outGroup);
  if (r.percent >= QUOTA_OUT_PERCENT) {
    if (s.out) return;
    setState(g, { low: true, out: true });
    return exhausted(core, g, room, { kind: "reading", percent: r.percent }, undefined, now);
  }
  // 用完后又回到线上线下之间: 只清掉用完, 不再预警
  if (s.low) return s.out ? setState(g, { low: true }) : undefined;
  setState(g, { low: true });
  const out = await aop.run(core, "agent.quota.low", { grant: g, room, meter: r.meter, percent: r.percent, threshold: QUOTA_LOW_PERCENT }, lowCore).catch((e: unknown) => (console.warn("切点 agent.quota.low 出错:", e), { skip: true }) as P<"agent.quota.low">["out"]);
  if (!out.skip && out.text) await systemLine(core, room, out.text, topicOf(core, g), { gid: g.id, kind: "low" });
}

/** 取到一个网关若干账号的额度: 记下读数, 接在这些账号上的单群 Agent 逐个判越线; 出错不影响读额度的那次请求。 */
export async function quotaSeen(core: Core, uid: string, gateway: string, accounts: readonly CloudAccountQuota[], now = Date.now(), outAgents: ReadonlySet<string> = new Set()): Promise<void> {
  if (!core.ctx) return;
  const onGateway = core.ctx.store.live(now).filter((g) => g.uid === uid && g.target?.gateway === gateway && roomOf(g));
  for (const q of accounts) {
    const r = quotaReading(q);
    if (!r || !q.accountId) continue;
    const key = acctKey(uid, gateway, q.accountId);
    const prev = lastLeft.get(key);
    lastLeft.set(key, { left: FULL - r.percent, at: now });
    agentsTouch();
    const same = prev !== undefined && band(FULL - prev.left) === band(r.percent);
    const mine = onGateway.filter((g) => g.target!.accountId === q.accountId && !(same && states.has(g.id)));
    for (const g of mine) await onReading(core, g, r, now, !!g.target!.agentId && outAgents.has(g.target!.agentId)).catch((e: unknown) => console.warn("额度预警失败:", e));
  }
}

/** 桥接回合失败 (网关回调出错): 原因像额度用完就按用完处理, 卡住的那条 @ 交给接手的。 */
export async function quotaFailed(core: Core, b: { gid: string; seq: number; room: string }, error: string, now = Date.now()): Promise<void> {
  const g = core.ctx?.store.grant(b.gid);
  if (!g || g.expires <= now) return;
  // 像额度用完 (#1266): 记下, 人员池与派活不再选它
  if (g.target?.agentId && quotaErrorLike(error)) markQuotaOut(g.uid, g.target.gateway, g.target.agentId, undefined, now);
  const ev = await core.store.bySeq(b.seq);
  const stuck = ev && !ev.deleted ? { seq: b.seq, by: senderUid(core, ev) ?? "", text: eventText(ev) } : undefined;
  await exhausted(core, g, b.room, { kind: "error", error }, stuck, now);
}

/** 单测用: 清掉内存里的读数与越线状态, 相当于 DO 被回收。 */
export const resetQuotaReadings = () => (lastLeft.clear(), states.clear());
