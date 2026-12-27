// 可比数 (#1736, 口径重做 #2041): 每个数都是单一任务细节的归一量, 分子 / 分母 / 单位同屏 (每次派活, 每回执回合, 每次 DO 请求);
// 今天对昨天, 本期对上一期的总量随调度量变, 不比; 归一量也只在两期的分母 (调度量) 差不多时才比, 差得多明确写 "不可比", 不下好坏
// 服务端在各自切点的 core 里算好随响应下发, 两端与 CLI 只渲染

// up: 越大越好 (完成率, 回执覆盖率); down: 越小越好 (没接成率, 每次请求的用量)
export type QuantBetter = "up" | "down";
// rate: 分子是分母里的一部分 (完成 / 派活), 写百分比, 差按百分点; per: 每个分母单位摊到的量 (行 / 次 DO 请求), 差按相对百分比
export type QuantKind = "rate" | "per";
export type QuantVerdict = "good" | "bad" | "flat" | "none";
// 一个归一量的分子与分母 (都是原始计数, 不预先除)
export type QuantFrac = { num: number; den: number };
// base: 和谁比; frac 是另一期同一分子分母 (分母差得多时不可比), target 是固定目标线 (如应回执全收到 100%), 与调度量无关, 总能比
export type QuantBase = { label: string; frac: QuantFrac } | { label: string; target: number };
// numUnit / denUnit: 分子分母各自的单位 ("次完成" / "次派活"); perUnit: per 类现值的单位 ("行/次请求"), 不写时用 numUnit; denName: 不可比时说哪个量不同 ("派活量")
export type Quant = { key: string; label: string; kind: QuantKind; better: QuantBetter; cur: QuantFrac; numUnit: string; denUnit: string; perUnit?: string; denName?: string; base?: QuantBase };
// 下发给端上的一行: text 是一句话 (归一现值 + 分子/分母 + 和谁比 + 好坏或不可比), verdict 给颜色; 不可比与没有基准都是 none
export type QuantLine = { key: string; text: string; verdict: QuantVerdict };

// 变化小于这些算持平: 比率差不到 1 个百分点, 每单位的量差不到 5%
const FLAT_PT = 0.01;
const FLAT_REL = 0.05;
// 两期分母 (调度量) 小的不到大的 80% 就不可比; 分母不到 20 的样本太少, 不下结论
export const QUANT_SAME_LOAD = 0.8;
export const QUANT_MIN_DEN = 20;
const PCT = 100;
const LOCALE = "zh-CN";

export const QUANT_VERDICT_TEXT: Record<QuantVerdict, string> = { good: "变好", bad: "变差", flat: "持平", none: "" };

export const quantNum = (n: number): string => n.toLocaleString(LOCALE, Math.abs(n) > 0 && Math.abs(n) < 1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 1 });
export const quantPct = (r: number): string => `${(r * PCT).toFixed(1)}%`;

/** 比率: 分母为 0 时给 undefined, 不当 0%。 */
export const quantRate = (part: number, whole: number): number | undefined => (whole > 0 ? part / whole : undefined);

const valueOf = (f: QuantFrac): number | undefined => quantRate(f.num, f.den);
const valueText = (q: Pick<Quant, "kind" | "perUnit" | "numUnit">, v: number) => (q.kind === "rate" ? quantPct(v) : `${quantNum(v)} ${q.perUnit ?? q.numUnit}`);
const fracText = (q: Pick<Quant, "numUnit" | "denUnit">, f: QuantFrac) => `${quantNum(f.num)} ${q.numUnit} / ${quantNum(f.den)} ${q.denUnit}`;

/** 两期能不能比: 固定目标线总能比; 另一期要两边分母都够样本, 且小的不低于大的 80%。 */
export function quantComparable(cur: QuantFrac, base: QuantBase): "ok" | "load" | "sample" {
  if ("target" in base) return cur.den >= QUANT_MIN_DEN ? "ok" : "sample";
  if (cur.den < QUANT_MIN_DEN || base.frac.den < QUANT_MIN_DEN) return "sample";
  return Math.min(cur.den, base.frac.den) / Math.max(cur.den, base.frac.den) >= QUANT_SAME_LOAD ? "ok" : "load";
}

/** 好坏: 能比时按方向比两边的归一值, 小于持平线算持平; 没有基准, 不可比, 样本太少都是 none。 */
export function quantVerdict(q: Quant): QuantVerdict {
  const v = valueOf(q.cur);
  if (!q.base || v === undefined || quantComparable(q.cur, q.base) !== "ok") return "none";
  const b = "target" in q.base ? q.base.target : valueOf(q.base.frac)!;
  const d = v - b;
  const flat = q.kind === "rate" ? Math.abs(d) < FLAT_PT : b === 0 ? d === 0 : Math.abs(d) / b < FLAT_REL;
  if (flat) return "flat";
  return (d > 0) === (q.better === "up") ? "good" : "bad";
}

function deltaText(q: Quant, v: number, b: number): string {
  const d = v - b;
  if (q.kind === "rate") return `${d >= 0 ? "高" : "低"} ${(Math.abs(d) * PCT).toFixed(1)} 个点`;
  if (!b) return `${d >= 0 ? "多" : "少"} ${quantNum(Math.abs(d))} ${q.perUnit ?? q.numUnit}`;
  return `${d >= 0 ? "多" : "少"} ${((Math.abs(d) / b) * PCT).toFixed(1)}%`;
}

/**
 * 一句话, 分子分母同屏:
 * "完成率 74.7% (1,067 次完成 / 1,429 次派活), 上一个 3 天 72.0% (900 次完成 / 1,250 次派活), 高 2.7 个点, 变好";
 * 两期分母差得多: "..., 上一个 3 天 ... , 派活量不同 (1,429 对 640 次派活), 不可比"; 没有基准写 noBase (不给就只写现值)。
 */
export function quantLine(q: Quant, noBase?: string): QuantLine {
  const v = valueOf(q.cur);
  const head = v === undefined ? `${q.label} 不算 (${fracText(q, q.cur)}, 分母为 0)` : `${q.label} ${valueText(q, v)} (${fracText(q, q.cur)})`;
  if (v === undefined) return { key: q.key, text: head, verdict: "none" };
  if (!q.base) return { key: q.key, text: noBase ? `${head}, ${noBase}` : head, verdict: "none" };
  const isTarget = "target" in q.base;
  const b = isTarget ? (q.base as { target: number }).target : valueOf((q.base as { frac: QuantFrac }).frac);
  const baseText = isTarget ? `${q.base.label} ${valueText(q, b!)}` : `${q.base.label} ${b === undefined ? "没有" : valueText(q, b)} (${fracText(q, (q.base as { frac: QuantFrac }).frac)})`;
  const cmp = quantComparable(q.cur, q.base);
  if (cmp === "sample") return { key: q.key, text: `${head}, ${baseText}, 样本太少 (分母不到 ${QUANT_MIN_DEN}), 不下结论`, verdict: "none" };
  if (cmp === "load") {
    const f = (q.base as { frac: QuantFrac }).frac;
    return { key: q.key, text: `${head}, ${baseText}, ${q.denName ?? "分母"}不同 (${quantNum(q.cur.den)} 对 ${quantNum(f.den)} ${q.denUnit}), 不可比`, verdict: "none" };
  }
  const verdict = quantVerdict(q);
  const word = QUANT_VERDICT_TEXT[verdict];
  return { key: q.key, text: `${head}, ${baseText}, ${deltaText(q, v, b!)}${word ? `, ${word}` : ""}`, verdict };
}

/** 弹窗副标题: 原来的一行后面接归一后的结论, 没有结论时照旧。 */
export const quantDescription = (head: string, quant?: readonly QuantLine[]): string => [head, (quant ?? []).map((q) => q.text).join("; ")].filter(Boolean).join(" · ");

/** 一组的结论: 有变差的先说变差, 都不差说变好或持平; 没有能比的为 none。 */
export function quantSummary(lines: readonly QuantLine[]): QuantVerdict {
  if (lines.some((l) => l.verdict === "bad")) return "bad";
  if (lines.some((l) => l.verdict === "good")) return "good";
  return lines.some((l) => l.verdict === "flat") ? "flat" : "none";
}

// 同口径每日汇总从这天 (UTC) 起记 (#1736): 之前的转发行在令牌吊销后的每天清理里整把删掉 (用完即收的临时令牌的派活, 超时, 拒接都没了), 回补出的天偏少, 不当基准
export const QUANT_CLEAN_FROM = Date.UTC(2026, 11, 27);
// 上一个 3 天整段落在同口径的天里的头一天: 起记那天再过两个 3 天 (本期 3 天, 上一期 3 天)
export const QUANT_PREV_FROM = QUANT_CLEAN_FROM + 6 * 86_400_000;
export const QUANT_NO_BASE = `上一期没有同口径记录 (每日汇总 ${new Date(QUANT_CLEAN_FROM).toISOString().slice(0, 10)} 起记), ${new Date(QUANT_PREV_FROM).toISOString().slice(0, 10)} 起有对照`;

// 每日汇总 (#1736): 上一期按整点小时求和, 窗口 [from, to) 取起点落在里面的小时
export const QUANT_HOUR_MS = 3_600_000;
export const QUANT_DAY_MS = 86_400_000;
export const quantHourFloor = (t: number): number => Math.floor(t / QUANT_HOUR_MS) * QUANT_HOUR_MS;
export const quantDayOf = (t: number): string => new Date(Math.floor(t / QUANT_DAY_MS) * QUANT_DAY_MS).toISOString().slice(0, 10);
// 一天一行: 群 -> 该天第几小时 (0..23) -> 计数数组 (各类自己定义下标)
export type QuantDayBody = Record<string, Record<string, number[]>>;

/** 把若干天的汇总在 [from, to) 里按群求和; sees 收窄到看的人能看的群。 */
export function quantSum(days: readonly { day: string; body: QuantDayBody }[], from: number, to: number, width: number, sees: (room: string) => boolean = () => true): number[] {
  const out = new Array<number>(width).fill(0);
  for (const d of days) {
    const start = Date.parse(`${d.day}T00:00:00Z`);
    for (const [room, hours] of Object.entries(d.body)) {
      if (!sees(room)) continue;
      for (const [h, v] of Object.entries(hours)) {
        const t = start + Number(h) * QUANT_HOUR_MS;
        if (t < from || t >= to) continue;
        v.forEach((n, i) => i < width && (out[i] = out[i]! + n));
      }
    }
  }
  return out;
}
