// 可比数 (#1736): 每个量化数都摆 现值, 和谁比 (上一期同长度 / 昨天同时段 / 红线 / 额度), 好坏方向, 一句结论; 服务端在各自切点的 core 里算好随响应下发, 两端与 CLI 只渲染

// up: 越大越好 (完成率, 回执覆盖率); down: 越小越好 (失败率, 用量)
export type QuantBetter = "up" | "down";
// pct: 0..1 的比率, 差值按百分点写; count: 计数, 差值按相对百分比写
export type QuantUnit = "pct" | "count";
export type QuantVerdict = "good" | "bad" | "flat" | "none";
// base: 和谁比; 没有可比的 (上一期没有同口径记录) 时不带; abs: 计数的差写绝对值 (几个小时), 不写相对百分比
export type Quant = { key: string; label: string; value: number; unit: QuantUnit; better: QuantBetter; suffix?: string; abs?: boolean; base?: { label: string; value: number } };
// 下发给端上的一行: text 是一句话 (现值 + 和谁比 + 差多少 + 好坏), verdict 给颜色
export type QuantLine = { key: string; text: string; verdict: QuantVerdict };

// 变化小于这些算持平: 比率差不到 1 个百分点, 计数差不到 5%
const FLAT_PT = 0.01;
const FLAT_REL = 0.05;
const PCT = 100;
const LOCALE = "zh-CN";

export const QUANT_VERDICT_TEXT: Record<QuantVerdict, string> = { good: "变好", bad: "变差", flat: "持平", none: "" };

export const quantNum = (n: number): string => n.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
export const quantPct = (r: number): string => `${(r * PCT).toFixed(1)}%`;
const valueText = (q: Pick<Quant, "unit" | "suffix">, v: number) => (q.unit === "pct" ? quantPct(v) : `${quantNum(v)}${q.suffix ?? ""}`);

/** 比率: 分母为 0 时给 undefined, 不当 0%。 */
export const quantRate = (part: number, whole: number): number | undefined => (whole > 0 ? part / whole : undefined);

/** 好坏: 按方向比现值与基准, 小于持平线算持平; 没有基准为 none。 */
export function quantVerdict(q: Quant): QuantVerdict {
  if (!q.base) return "none";
  const d = q.value - q.base.value;
  const flat = q.unit === "pct" ? Math.abs(d) < FLAT_PT : q.base.value === 0 ? d === 0 : Math.abs(d) / q.base.value < FLAT_REL;
  if (flat) return "flat";
  return (d > 0) === (q.better === "up") ? "good" : "bad";
}

/** 差多少: 比率写 "高 3.5 个点", 计数写 "多 19.9%" (基准为 0 时写差值)。 */
export function quantDelta(q: Quant): string {
  if (!q.base) return "";
  const d = q.value - q.base.value;
  if (q.unit === "pct") return `${d >= 0 ? "高" : "低"} ${(Math.abs(d) * PCT).toFixed(1)} 个点`;
  if (!q.base.value || q.abs) return `${d >= 0 ? "多" : "少"} ${quantNum(Math.abs(d))}${q.suffix ?? ""}`;
  return `${d >= 0 ? "多" : "少"} ${((Math.abs(d) / q.base.value) * PCT).toFixed(1)}%`;
}

// 同口径每日汇总从这天 (UTC) 起记 (#1736): 之前的转发行在令牌吊销后的每天清理里整把删掉 (用完即收的临时令牌的派活, 超时, 拒接都没了), 回补出的天偏少, 不当基准
export const QUANT_CLEAN_FROM = Date.UTC(2026, 11, 27);
// 上一个 3 天整段落在同口径的天里的头一天: 起记那天再过两个 3 天 (本期 3 天, 上一期 3 天)
export const QUANT_PREV_FROM = QUANT_CLEAN_FROM + 6 * 86_400_000;
export const QUANT_NO_BASE = `上一期没有同口径记录 (每日汇总 ${new Date(QUANT_CLEAN_FROM).toISOString().slice(0, 10)} 起记), ${new Date(QUANT_PREV_FROM).toISOString().slice(0, 10)} 起有对照`;

/** 一句话: "完成率 82.6%, 上一个 3 天 79.1%, 高 3.5 个点, 变好"; 没有基准写从哪天起有对照 (QUANT_NO_BASE)。 */
export function quantLine(q: Quant, noBase = QUANT_NO_BASE): QuantLine {
  const verdict = quantVerdict(q);
  const head = `${q.label} ${valueText(q, q.value)}`;
  if (!q.base) return { key: q.key, text: `${head}, ${noBase}`, verdict };
  const word = QUANT_VERDICT_TEXT[verdict];
  return { key: q.key, text: `${head}, ${q.base.label} ${valueText(q, q.base.value)}, ${quantDelta(q)}${word ? `, ${word}` : ""}`, verdict };
}

/** 弹窗副标题: 原来的一行后面接可比的结论 (#1736), 没有结论时照旧。 */
export const quantDescription = (head: string, quant?: readonly QuantLine[]): string => [head, (quant ?? []).map((q) => q.text).join("; ")].filter(Boolean).join(" · ");

/** 一组的结论: 有变差的先说变差, 都不差说变好或持平; 没有任何对照说还在攒上一期。 */
export function quantSummary(lines: readonly QuantLine[]): QuantVerdict {
  if (lines.some((l) => l.verdict === "bad")) return "bad";
  if (lines.some((l) => l.verdict === "good")) return "good";
  return lines.some((l) => l.verdict === "flat") ? "flat" : "none";
}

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
