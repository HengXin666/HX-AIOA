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
// 交接观测起记的时刻 (#2429 部署完成, 2026-12-31 23:34 UTC+8): 这之前整天都没有观测行
export const HANDOFF_SINCE = Date.UTC(2026, 11, 31, 15, 34);
// 缺的天为什么没有样本 (#2420): before 起记前; none 记着但这天没有派活与交接 (群里没有 @ 外接令牌的消息); unread VPS 存储取不到, 只查了 Hub 表 (也没有)
export const HANDOFF_MISS_WHY = ["before", "none", "unread"] as const;
export type HandoffMissWhy = (typeof HANDOFF_MISS_WHY)[number];
export const HANDOFF_MISS_TEXT: Record<HandoffMissWhy, string> = {
  before: "起记前: 交接观测上线前没有记录",
  none: "这天没有交接: 记着, 但没有人或 Agent 在群里 @ 外接令牌派活或接力",
  unread: "读不到: VPS 存储取不到, 只查了 Hub 表 (也没有); 没配 VPS 的部署等同这天没有交接",
};
// 读接口: days 有数的天, missing 缺的天, why 每个缺的天的原因 (老服务端没有); fake 是假完成代理指标的分子分母
export type HandoffQuant = { since: number; now: number; days: string[]; missing: string[]; why?: Record<string, HandoffMissWhy>; topics: number; switches: HandoffDist; hops: HandoffDist; cuts: number; pingpong: HandoffDist; fake: { num: number; den: number }; quiet: HandoffDist; gaps: HandoffDist; shadow: HandoffShadow[] };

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
export function handoffQuant(days: readonly HandoffDay[], x: { since: number; now: number; missing: string[]; why?: Record<string, HandoffMissWhy> }, sees: (room: string) => boolean = () => true): HandoffQuant {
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
    ...(x.why ? { why: x.why } : {}),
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

// 十四天报告 (#2540): 满 HANDOFF_QUANT_DAYS 天有数才给阈值建议, 取影子规则分布的 P90 (大于才拦); 只是建议, 常量由主人看报告后另开 PR 写进协议, 之前仍只记不拦
export const HANDOFF_REPORT_TITLE = "交接报告";
export const HANDOFF_SUGGEST_PCT: Pct = "p90";
// 样本少于这个的建议标 "样本不足"
export const HANDOFF_SUGGEST_MIN_N = 30;
export const HANDOFF_REPORT_FILE = "handoff-report";
type Unit = "count" | "ms";
const COUNT: Unit = "count";
const MS: Unit = "ms";
// 每条影子规则对应 #2420 方案里将来要写的协议常量
export const HANDOFF_RULE_META: Record<HandoffRule, { key: string; label: string; unit: Unit }> = {
  switch: { key: "HANDOFF_SWITCH_MAX", label: "转手次数", unit: COUNT },
  pingpong: { key: "PINGPONG_ROUNDS_MAX", label: "同一对来回", unit: COUNT },
  depth: { key: "HOP_ESCALATE_AT", label: "链路深度", unit: COUNT },
  idle: { key: "IDLE_STALL_MS", label: "空转时长", unit: MS },
};
export type HandoffSuggestItem = { rule: HandoffRule; key: string; label: string; unit: Unit; pct: Pct; value: number; n: number; over: number; thin: boolean };
// have 有数的天, need 要满几天, readyOn 按现在的进度哪天满 (UTC 日, 没数时空)
export type HandoffSuggest = { ready: boolean; have: number; need: number; readyOn: string; items: HandoffSuggestItem[] };

const DAY_MS = 86_400_000;
const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** 阈值建议: 每条规则取影子分布的 P90 与 "按它拦会拦多少件"; 不满 14 天 ready 为 false, 数照给供预览。 */
export function handoffSuggest(q: HandoffQuant, need = HANDOFF_QUANT_DAYS): HandoffSuggest {
  const have = q.days.length;
  const last = [...q.days].sort().at(-1);
  const items = HANDOFF_RULES.map((rule) => {
    const s = q.shadow.find((x) => x.rule === rule);
    const dist = s?.dist ?? handoffDist([]);
    const pct = HANDOFF_SUGGEST_PCT;
    return { rule, ...HANDOFF_RULE_META[rule], pct, value: dist[pct], n: dist.n, over: s?.over[pct] ?? 0, thin: dist.n < HANDOFF_SUGGEST_MIN_N };
  });
  return { ready: have >= need, have, need, readyOn: last ? addDays(last, Math.max(0, need - have)) : "", items };
}

/** 量的文字: 时长按分钟, 次数原样。 */
export const handoffValueText = (unit: Unit, v: number): string => (unit === MS ? `${Math.round(v / 6_000) / 10} 分钟` : String(v));

const distRow = (label: string, d: HandoffDist, unit: Unit) => `| ${label} | ${d.n} | ${[d.p50, d.p90, d.p95, d.max].map((v) => handoffValueText(unit, v)).join(" | ")} |`;
export const handoffFakeText = (f: HandoffQuant["fake"]): string => `${f.num}/${f.den}${f.den ? ` (${Math.round((f.num / f.den) * 1000) / 10}%)` : ""}`;

/** 连着的天并成一段: "a 到 b (n 天)", 单天原样。 */
function dayRuns(days: readonly string[]): string {
  const s = [...days].sort();
  const runs: string[][] = [];
  for (const d of s) {
    const r = runs.at(-1);
    if (r && addDays(r.at(-1)!, 1) === d) r.push(d);
    else runs.push([d]);
  }
  return runs.map((r) => (r.length > 1 ? `${r[0]} 到 ${r.at(-1)} (${r.length} 天)` : r[0]!)).join(", ");
}

/** 无样本原因一行一个原因: "<原因>: <天段>"; 老服务端没给原因的归 "原因未知"。报告与 Web 空态共用。 */
export function handoffMissLines(q: Pick<HandoffQuant, "missing" | "why">): string[] {
  const by = new Map<string, string[]>();
  for (const d of q.missing) {
    const w = q.why?.[d];
    const k = w ? HANDOFF_MISS_TEXT[w] : "原因未知: 服务端没给 (部署早于 #2420 无样本原因)";
    (by.get(k) ?? by.set(k, []).get(k)!).push(d);
  }
  return [...by].map(([k, ds]) => `${k}: ${dayRuns(ds)}`);
}

/** 报告里的无样本原因一节: 一天都没有时开头写明, 不只给空表; 不缺天不写。 */
export function handoffMissMd(q: Pick<HandoffQuant, "days" | "missing" | "why">): string[] {
  if (!q.missing.length) return [];
  const head = q.days.length ? [] : ["本期没有样本, 下面的分布与建议全是 0; 原因如下。", ""];
  return ["## 无样本原因", "", ...head, ...handoffMissLines(q).map((l) => `- ${l}`), ""];
}

/** 报告正文 (Markdown): 无样本原因, 分布, 影子命中, 阈值建议; 工作流产物与 Web 下载共用。 */
export function handoffReportMd(q: HandoffQuant, s: HandoffSuggest, at: string): string {
  const span = q.days.length ? `${[...q.days].sort()[0]} 到 ${[...q.days].sort().at(-1)}` : "无";
  const out = [
    `# 交接量化${s.need}天报告`,
    "",
    `生成: ${at} · 有数的天: ${span} (${s.have} 天, 缺 ${q.missing.length} 天) · 件数 ${q.topics}`,
    "",
    ...handoffMissMd(q),
    "## 分布",
    "",
    "| 量 | 样本 | P50 | P90 | P95 | 最大 |",
    "| --- | --- | --- | --- | --- | --- |",
    distRow("转手次数", q.switches, COUNT),
    distRow("链路深度 (第几手)", q.hops, COUNT),
    distRow("同一对来回", q.pingpong, COUNT),
    distRow("回合内最长静默", q.quiet, MS),
    distRow("落定到下一手", q.gaps, MS),
    "",
    `断链 ${q.cuts} 次; 假完成代理 (落定完成后 24 小时内再派或被追问) ${handoffFakeText(q.fake)}`,
    "",
    "## 影子检测: 阈值取某分位时会拦多少件",
    "",
    "| 规则 | 样本 | P50 拦 | P90 拦 | P95 拦 |",
    "| --- | --- | --- | --- | --- |",
    ...s.items.map((i) => {
      const o = q.shadow.find((x) => x.rule === i.rule)?.over;
      return `| ${i.label} (${i.rule}) | ${i.n} | ${o?.p50 ?? 0} | ${o?.p90 ?? 0} | ${o?.p95 ?? 0} |`;
    }),
    "",
    "## 阈值建议",
    "",
  ];
  if (!s.ready) out.push(`还差 ${s.need - s.have} 天才满 ${s.need} 天${s.readyOn ? `, 按现在的进度约 ${s.readyOn} 满` : ""}; 满了再按 ${HANDOFF_SUGGEST_PCT.toUpperCase()} 给建议。下面是到今天为止的预览, 不作数。`, "");
  out.push("| 常量 | 规则 | 取 | 值 | 样本 | 按它拦 | 备注 |", "| --- | --- | --- | --- | --- | --- | --- |");
  for (const i of s.items) out.push(`| \`${i.key}\` | ${i.label} | ${i.pct.toUpperCase()} | ${handoffValueText(i.unit, i.value)} | ${i.n} | ${i.over} | ${i.thin ? `样本不足 ${HANDOFF_SUGGEST_MIN_N}` : ""} |`);
  out.push("", "仍是影子模式: 检测器只记不拦; 常量由主人看过报告拍板后另开 PR 写进协议, 注释引用本报告与所取分位。", "");
  return out.join("\n");
}
