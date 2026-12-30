// 交接观测 (#2420): 每次派活, 交接, 断链记一行, 落定补结局; 按天按议题汇成五个量的原始样本, 阈值等 14 天分布出来再定, 之前检测器只记不拦
import { API_V1 } from "./constants";
import { PATH_CTX } from "./ctx";

export const PATH_HANDOFF_QUANT = `${API_V1}/dispatch/handoff-quant`;
export const PATH_CTX_HANDOFF_QUANT = `${PATH_CTX}/dispatch/handoff-quant`;
// 读接口默认看几天, 最多几天 (每日归档留 30 天)
export const HANDOFF_QUANT_DAYS = 14;
export const HANDOFF_KEEP_DAYS = 30;
// 落定后这么久内同一件事再派或主人追问, 算进假完成代理指标
export const HANDOFF_FOLLOW_MS = 86_400_000;
// 派活方是人时 from 写 user:<账号 id>; 机器人写它的来源 id (外接令牌是 ctx:<令牌 id>, 与 to 同形)
export const HANDOFF_FROM_USER = "user:";
// 这件事的键: 议题 t:<议题 id>; 不在议题里的接着引用或上一手的键, 都没有时 m:<群>:<触发消息 seq>
export const HANDOFF_TOPIC = "t:";
export const HANDOFF_MSG = "m:";

export type HandoffEnd = "done" | "failed" | "timeout";
// at 派出时刻; seq 触发消息; topic 这件事的键; from 派活方; to 接活的 ctx:<令牌 id>, 断链为空; hop 第几手 (触发消息的 hopOf + 1, 人派的是 1); cut 超过接力深度没触发
// settledAt / end 落定时补; quietMs 回合开着时最长一段没有新进展; chased 落定后主人在同一件事里追问或引用了它的回合卡; redo 只在汇总时算
export type HandoffObs = { at: number; room: string; seq: number; topic: string; from: string; to: string; hop: number; cut: boolean; settledAt?: number; end?: HandoffEnd; quietMs?: number; chased?: boolean; redo?: boolean };
// 检测器的一次命中: 规则与它量到的值 (影子模式只记不拦)
export type HandoffHit = { rule: string; value: number };
// 一天一件事的样本: n 派出次数 (不含断链); switches 转手; hops 每行第几手; cuts 断链; pingpong 同一对来回的最长串; done / fake 落定完成与其中 24 小时内再派或被追问的; quiet 回合内最长静默; gaps 落定到下一手的间隔
export type HandoffTopicDay = { room: string; topic: string; n: number; switches: number; hops: number[]; cuts: number; pingpong: number; done: number; fake: number; quiet: number[]; gaps: number[]; hits?: HandoffHit[] };
export type HandoffDayBody = { topics: HandoffTopicDay[] };
export type HandoffDay = { day: string; body: HandoffDayBody };

export const HANDOFF_RULES = ["switch", "pingpong", "depth", "idle"] as const;
export type HandoffRule = (typeof HANDOFF_RULES)[number];
export const HANDOFF_PCTS = { p50: 0.5, p90: 0.9, p95: 0.95 } as const;
type Pct = keyof typeof HANDOFF_PCTS;
export type HandoffDist = { n: number; max: number } & Record<Pct, number>;
// over: 如果阈值取该分位 (大于才拦), 会拦多少件事
export type HandoffShadow = { rule: string; dist: HandoffDist; over: Record<Pct, number> };
// 读接口: days 有数的天, missing 缺的天; fake 是假完成代理指标的分子分母
export type HandoffQuant = { since: number; now: number; days: string[]; missing: string[]; topics: number; switches: HandoffDist; hops: HandoffDist; cuts: number; pingpong: HandoffDist; fake: { num: number; den: number }; quiet: HandoffDist; gaps: HandoffDist; shadow: HandoffShadow[] };

const byTime = (a: HandoffObs, b: HandoffObs) => a.at - b.at || a.seq - b.seq;
const live = (rows: readonly HandoffObs[]) => rows.filter((r) => !r.cut).sort(byTime);

/** 转手次数: 按时间排, 接活的换了几次。 */
export function handoffSwitches(rows: readonly HandoffObs[]): number {
  const r = live(rows);
  return r.filter((x, i) => i > 0 && x.to !== r[i - 1]!.to).length;
}

/** 同一对来回: 相邻两手正好反向 (A 给 B, B 给 A) 连成串, 取最长的手数; 不到一个来回给 0。 */
export function handoffPingpong(rows: readonly HandoffObs[]): number {
  const r = live(rows);
  let best = 0;
  let run = 0;
  r.forEach((x, i) => {
    const p = r[i - 1];
    run = p && x.from === p.to && x.to === p.from ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return best >= 2 ? best : 0;
}

/** 落定后 24 小时内同一件事又派给了谁 (rows 是这件事的全部行)。 */
export const handoffRedo = (r: HandoffObs, rows: readonly HandoffObs[]): boolean => !!r.settledAt && rows.some((x) => !x.cut && x !== r && x.at > r.settledAt! && x.at <= r.settledAt! + HANDOFF_FOLLOW_MS);

/** 一天一件事: day 是这天派出的行, all 是这件事已知的全部行 (算再派与落定后的间隔要看后面几天)。 */
export function handoffTopicDay(day: readonly HandoffObs[], all: readonly HandoffObs[]): HandoffTopicDay {
  const r = live(day);
  const rest = live(all);
  const done = r.filter((x) => x.end === "done");
  const gaps = r.flatMap((x) => {
    const next = x.settledAt ? rest.find((y) => byTime(y, x) > 0) : undefined;
    return next && x.settledAt && next.at > x.settledAt ? [next.at - x.settledAt] : [];
  });
  return {
    room: day[0]?.room ?? "",
    topic: day[0]?.topic ?? "",
    n: r.length,
    switches: handoffSwitches(r),
    hops: day.map((x) => x.hop),
    cuts: day.length - r.length,
    pingpong: handoffPingpong(r),
    done: done.length,
    fake: done.filter((x) => x.chased || handoffRedo(x, all)).length,
    quiet: r.flatMap((x) => (x.quietMs === undefined ? [] : [x.quietMs])),
    gaps,
  };
}

/** 一天的汇总: rows 是这天起到之后能看到的行, 只取 at 在这天的按件归; 每件事带上它全部的行。 */
export function handoffDayBody(rows: readonly HandoffObs[], dayStart: number, dayMs: number): HandoffDayBody {
  const all = new Map<string, HandoffObs[]>();
  for (const r of rows) (all.get(r.topic) ?? all.set(r.topic, []).get(r.topic)!).push(r);
  const topics: HandoffTopicDay[] = [];
  for (const list of all.values()) {
    const day = list.filter((r) => r.at >= dayStart && r.at < dayStart + dayMs);
    if (day.length) topics.push(handoffTopicDay(day, list));
  }
  return { topics };
}

/** 影子检测器 core:shadow 量的值: 四条规则各报这件事这天的值, 不判阈值。 */
export const handoffShadowCore = (t: HandoffTopicDay): HandoffHit[] => [
  { rule: "switch", value: t.switches },
  { rule: "pingpong", value: t.pingpong },
  { rule: "depth", value: Math.max(0, ...t.hops) },
  { rule: "idle", value: Math.max(0, ...t.quiet, ...t.gaps) },
];

/** 分位数按最近秩 (排好后第 ceil(p * n) 个); 没有样本全 0。 */
export function handoffDist(xs: readonly number[]): HandoffDist {
  const s = [...xs].sort((a, b) => a - b);
  const at = (p: number) => (s.length ? s[Math.max(0, Math.ceil(p * s.length) - 1)]! : 0);
  return { n: s.length, p50: at(HANDOFF_PCTS.p50), p90: at(HANDOFF_PCTS.p90), p95: at(HANDOFF_PCTS.p95), max: s.length ? s[s.length - 1]! : 0 };
}

const overOf = (xs: readonly number[], d: HandoffDist): Record<Pct, number> => ({ p50: xs.filter((x) => x > d.p50).length, p90: xs.filter((x) => x > d.p90).length, p95: xs.filter((x) => x > d.p95).length });

/** 读接口的数: 若干天的样本按看的人能看的群收窄后合起来, 每个量出分位, 每条检测规则出 "按某分位拦会拦多少"。 */
export function handoffQuant(days: readonly HandoffDay[], x: { since: number; now: number; missing: string[] }, sees: (room: string) => boolean = () => true): HandoffQuant {
  const ts = days.flatMap((d) => d.body.topics).filter((t) => sees(t.room));
  const hits = new Map<string, number[]>();
  for (const t of ts) for (const h of t.hits ?? []) (hits.get(h.rule) ?? hits.set(h.rule, []).get(h.rule)!).push(h.value);
  const shadow = [...hits].map(([rule, xs]) => {
    const dist = handoffDist(xs);
    return { rule, dist, over: overOf(xs, dist) };
  });
  return {
    since: x.since,
    now: x.now,
    days: days.map((d) => d.day),
    missing: x.missing,
    topics: ts.length,
    switches: handoffDist(ts.map((t) => t.switches)),
    hops: handoffDist(ts.flatMap((t) => t.hops)),
    cuts: ts.reduce((n, t) => n + t.cuts, 0),
    pingpong: handoffDist(ts.map((t) => t.pingpong)),
    fake: { num: ts.reduce((n, t) => n + t.fake, 0), den: ts.reduce((n, t) => n + t.done, 0) },
    quiet: handoffDist(ts.flatMap((t) => t.quiet)),
    gaps: handoffDist(ts.flatMap((t) => t.gaps)),
    shadow,
  };
}
