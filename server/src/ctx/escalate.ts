import { HUB_LIMITS, HUB_LIMITS_REPORT, hubShadow, type CtxIdleItem, type HubHit, type HubLevel, type HubLimits, type HubOption, type HubShadowHit, type HubSnapshot, type HubStance, type ThreadEscalateWhy } from "@hx-aioa/protocol";
import { hubLine, type HubPoints } from "./hub-detect";

// 升级链 (#2421): 第一级在线程里 escalate 给总调度 (对账的调度方), 总调度时限内没解决才进第二级 "需要你看", 附双方立场与推荐选项
// 影子期 (HUB_LIMITS_REPORT 为 null) 不升级, 命中只进送达簿; 第二级的时限同样取 L0 报告
type P<K extends keyof HubPoints> = HubPoints[K];
const STANCE_KINDS = new Set(["answer", "result"]);
const STANCE_MAX = 80;
const OPTIONS_MAX = 3;
const LEVEL_HEAD: Record<HubLevel, string> = { 1: "请总调度拍板 (改派, 拍板或拆开)", 2: "总调度没解决, 需要你看" };

/** hub.shadow 的 core: 阈值报告没出就全部只记 (标本该升到第一级), 出了就全部放行。 */
export const shadowCore =
  (report: string | null = HUB_LIMITS_REPORT) =>
  async ({ hits }: P<"hub.shadow">["in"]): Promise<P<"hub.shadow">["out"]> =>
    hubShadow(report) ? { shadow: hits.map((h) => shadowOf(h, 1)), pass: [] } : { shadow: [], pass: hits };

export const shadowOf = (h: HubHit, level: HubLevel): HubShadowHit => ({ key: h.key, kind: h.kind, room: h.room, ...(h.topic ? { topic: h.topic } : {}), ...(h.thread ? { thread: h.thread } : {}), level, evidence: h.evidence, ...(h.measure !== undefined ? { measure: h.measure } : {}) });

/** 该升到第几级: 第一级送过, 过了 escalateAfter 还在就第二级; 时限没定就停在第一级。 */
export function levelOf(firstAt: number | undefined, now: number, limits: HubLimits = HUB_LIMITS): HubLevel {
  return firstAt !== undefined && limits.escalateAfter !== undefined && now - firstAt >= limits.escalateAfter ? 2 : 1;
}

/** 双方立场: 每一方在命中线程里最后一条 answer / result 的摘要; 没说过的不列。 */
export function stancesOf(hit: HubHit, snap: HubSnapshot): HubStance[] {
  const t = snap.threads.find((x) => x.id === hit.thread);
  if (!t) return [];
  return hit.parties.flatMap((who) => {
    const m = [...t.msgs].reverse().find((x) => x.from === who && STANCE_KINDS.has(x.kind) && x.text);
    return m ? [{ who, text: m.text!.slice(0, STANCE_MAX) }] : [];
  });
}

/** 推荐选项 (系统按规则给, 总调度可经切点改): 有立场的各一个 "按 X 的", 再加按种类的改派 / 拆开 / 交回。 */
export function optionsOf(hit: HubHit, stances: HubStance[], snap: HubSnapshot): HubOption[] {
  const pick = stances.map((s) => ({ id: `decide:${s.who}`, label: `按 ${s.who} 的结论拍板` }));
  const parent = hit.topic ? snap.ledgers.find((l) => l.topic === hit.topic)?.owner?.parent : undefined;
  const byKind: Record<HubHit["kind"], HubOption[]> = {
    pingpong: [{ id: "split", label: "拆成两个议题各自做" }],
    wait_cycle: [{ id: "break", label: `先让 ${hit.parties[0]} 不等对方, 按现有信息往下做` }],
    over_rounds: [{ id: "close", label: "收口: 要求接收方交结果" }],
    reply_late: [{ id: "nudge", label: "再催一次, 给新的最晚回复时间" }],
    lease_expired: [parent ? { id: "return", label: `交回 ${parent}` } : { id: "renew", label: "让原负责人续租" }],
  };
  const out = [...pick, ...byKind[hit.kind], { id: "reassign", label: "改派给别的 Agent" }];
  return [...new Map(out.map((o) => [o.id, o])).values()].slice(0, OPTIONS_MAX);
}

/** hub.escalate 的 core: 第一级发给总调度, 第二级给主人 ("需要你看", 不 @ 调度方); 正文写事实, 立场与选项另带。 */
export const escalateCore =
  () =>
  async ({ hit, level, snap, dispatchers }: P<"hub.escalate">["in"]): Promise<P<"hub.escalate">["out"]> => {
    const stances = stancesOf(hit, snap);
    const options = optionsOf(hit, stances, snap);
    const text = [`${LEVEL_HEAD[level]}: ${hubLine(hit)}`, ...stances.map((s) => `  ${s.who}: ${s.text}`), ...options.map((o, i) => `  ${i + 1}. ${o.label}`)].join("\n");
    return { to: level === 1 ? dispatchers : [], text, stances, options };
  };

/** 命中种类对应线程 escalate 的原因; 第一级有线程的经它在线程里发 (#2421 ②)。 */
export const HUB_WHY: Record<HubHit["kind"], ThreadEscalateWhy> = { pingpong: "pingpong", wait_cycle: "wait_cycle", over_rounds: "rounds", reply_late: "timeout", lease_expired: "lease" };

/** 放行的命中折成对账卡点: 键沿用 <种类>:<议题或线程>, 第二级另起键, 与无人干活同一份去重。 */
export const itemOf = (hit: HubHit, level: HubLevel, out: P<"hub.escalate">["out"]): CtxIdleItem => ({
  key: level === 2 ? `${hit.key}:need` : hit.key,
  kind: hit.kind,
  room: hit.room,
  ...(hit.topic ? { topic: hit.topic } : {}),
  ...(hit.thread && level === 1 ? { thread: hit.thread } : {}),
  to: out.to,
  text: out.text,
  hub: { level, stances: out.stances, options: out.options },
});
