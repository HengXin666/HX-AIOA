// 转发记录到状态条 (#681, #2350): 都经 turnStateOf 判, 这里只挑哪一回合与留多久
import { CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_LABEL, CTX_WORK_SHOW_MS, MENTION_REASON, ctxQueueText, ctxWorkOf, type CtxBridgeRow, type CtxWork } from "./ctx";
import { TURN_LABEL, TURN_UNSURE_LABEL, turnOpen, turnStateOf, type TurnFacts, type TurnState, type TurnView } from "./turn-state";

type Judged = { r: CtxBridgeRow; v: TurnView };
// 状态最晚留到何时: 还会有心跳的 (等回调, 盯梢, 等人) 从最近心跳再给 31 分钟, 落定的就是落定那刻
const endOf = ({ r, v }: Judged): number => v.beat + (r.state === "forwarded" || r.state === "watching" || v.state === "blocked" ? CTX_BRIDGE_TIMEOUT_MS : 0);
const newest = (xs: readonly Judged[]): Judged | undefined => xs.reduce<Judged | undefined>((a, x) => (!a || x.r.at > a.r.at ? x : a), undefined);

/** 一次转发的回合还开着 (turnStateOf 是收到, 工作中, 回复中, 等人或疑似掉线)。 */
export const ctxBridgeTurnOpen = (r: CtxBridgeRow, now: number): boolean => turnOpen(turnStateOf(r, {}, now).state);

/** 状态条上的字: 问不清忙闲时 "确认中" (#2403), 有九态按九态, 老服务端没给按 state。 */
export const ctxWorkLabel = (w: Pick<CtxWork, "state" | "turn" | "unsure">): string => (w.unsure && w.state === "working" ? TURN_UNSURE_LABEL : w.turn ? TURN_LABEL[w.turn] : CTX_WORK_LABEL[w.state]);
// 问不清只标在还在跑的这几态上 (排队, 等人, 疑似掉线各有自己的字)
const UNSURE_ON: ReadonlySet<TurnState> = new Set<TurnState>(["delivered", "working", "replying"]);

/**
 * 切点 agent.mention.work 的 core: 开着的回合里最新一回合的状态是工作中一类 (等回调的带截止); 否则排队; 否则最后落定的是出错或掉线且不到 2 分钟就带原因显示; facts 只用在最新一回合。
 * facts.beat (盯梢或 hxoad 见网关仍在跑, #2403) 续上心跳: 没有新回复的长任务不会过 31 分钟就从状态条消失; facts.unsure 在最新一回合还在跑时标 unsure (两端写 "确认中")。
 */
export function ctxBridgeWork(rows: readonly CtxBridgeRow[], now: number, facts: TurnFacts = {}): { work: CtxWork; until: number } | null {
  const top = rows.reduce<CtxBridgeRow | null>((a, r) => (!a || r.at > a.at ? r : a), null);
  const all = rows.map((r) => ({ r, v: turnStateOf(r, r === top ? facts : {}, now) }));
  const live = all.filter((x) => turnOpen(x.v.state));
  const head = newest(live);
  if (head) {
    const waiting = live.filter((x) => x.r.state === "forwarded");
    const doing = newest(live.filter((x) => x.r.live))?.r.live;
    const unsure = !!facts.unsure && head.r === top && UNSURE_ON.has(head.v.state);
    const work: CtxWork = { state: "working", turn: head.v.state, ...(waiting.length ? { due: Math.max(...waiting.map(endOf)) } : {}), ...(doing ? { live: doing } : {}), ...(unsure ? { unsure: true as const } : {}) };
    return { work, until: Math.max(...live.map(endOf)) + CTX_WORK_SHOW_MS };
  }
  const queued = rows.filter((r) => r.state === "queued").at(-1);
  if (queued) return { work: { state: "working", turn: "queued", live: queued.live || ctxQueueText(1) }, until: now + CTX_BRIDGE_TIMEOUT_MS };
  const last = all.reduce<Judged | null>((a, x) => (!a || endOf(x) > endOf(a) ? x : a), null);
  if (!last || last.v.state === "done" || endOf(last) + CTX_WORK_SHOW_MS <= now) return null;
  const work: CtxWork = last.v.state === "failed" ? { state: "failed", turn: "failed", reason: last.r.reason || MENTION_REASON.replyFail } : { state: "timeout", turn: "offline", reason: MENTION_REASON.timeout };
  return { work, until: endOf(last) + CTX_WORK_SHOW_MS };
}

/** 输入框上方的工作轨 (#712, 同安卓 ChatWorkRail): 工作中一类的 Agent 各一行, text 是上游此刻在做什么, 没有时 "X <状态>"; 出错与掉线仍在状态行。 */
export function agentWorkRail(bots: readonly { id: string; name: string; work?: CtxWork }[], now: number): { id: string; name: string; text: string; live: boolean }[] {
  const seen = new Set<string>();
  return bots.flatMap((b) => {
    const w = ctxWorkOf(b, now);
    if (w.state !== "working" || seen.has(b.id)) return [];
    seen.add(b.id);
    return [{ id: b.id, name: b.name, text: w.live ? `${b.name}: ${w.live}` : `${b.name} ${ctxWorkLabel(w)}`, live: !!w.live }];
  });
}

/** 状态行里 Agent 那几段: 出错与掉线各一段带原因排在前面 (窄屏截断时先看到), 工作中一类按状态字并成 "甲, 乙 工作中" 在后。 */
export function agentWorkParts(bots: readonly { name: string; work?: CtxWork }[], now: number): string[] {
  const all = bots.map((b) => ({ name: b.name, w: ctxWorkOf(b, now) }));
  const busy = new Map<string, Set<string>>();
  for (const b of all.filter((x) => x.w.state === "working")) busy.set(ctxWorkLabel(b.w), (busy.get(ctxWorkLabel(b.w)) ?? new Set()).add(b.name));
  const ended = all.filter((b) => b.w.state !== "working").map((b) => `${b.name} ${ctxWorkLabel(b.w)}${b.w.reason ? `: ${b.w.reason}` : ""}`);
  return [...ended, ...[...busy].map(([label, names]) => `${[...names].join(", ")} ${label}`)];
}
