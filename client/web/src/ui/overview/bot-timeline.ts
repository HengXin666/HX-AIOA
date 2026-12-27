// Agent 看板时间轴的换算 (#17938, 照 Orca「Bot 工作面板」src/timeline.ts): 范围, 刻度, 合并相邻, 按时刻查值。纯函数, 自测见 bot-timeline.check.ts; 安卓同口径在 kit/BotTimeline.kt。
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const BJ = 8 * HOUR;

export type Range = "day" | "work" | "3" | "6";
export const RANGES: { id: Range; label: string; title?: string }[] = [
  { id: "day", label: "全天 24h" },
  { id: "work", label: "工作时段", title: "08:00 – 20:00" },
  { id: "3", label: "近 3h" },
  { id: "6", label: "近 6h" },
];
/** 缩放: 按钮在 1 / 2 / 4 倍间切, 滚轮与双指在 1 到 8 倍间连续调。 */
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 8;
export const zoomStep = (z: number) => (z >= 4 ? 1 : z < 2 ? 2 : 4);
export const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
/** 相邻两段在屏上间距不超过这么多像素就连成一块 (Orca MERGE_GAP), 空档不计时。 */
export const MERGE_GAP_PX = 3;

export type Period = { from: number; to: number };
export const bjMidnight = (t: number) => Math.floor((t + BJ) / DAY) * DAY - BJ;
export const isRange = (v: unknown): v is Range => RANGES.some((r) => r.id === v);

export function windowFor(range: Range, now: number): Period {
  const zero = bjMidnight(now);
  if (range === "work") return { from: zero + 8 * HOUR, to: zero + 20 * HOUR };
  // 近 3h / 近 6h 同原作: 现在居中, 右半边留给接下来 (只作参照, 不会有数据)
  if (range === "3" || range === "6") return { from: now - Number(range) * HOUR, to: now + Number(range) * HOUR };
  return { from: zero, to: zero + DAY };
}

/** 拖到某刻的读数: 跨日写 昨日 / 明日, 现在之后写 未来 (同原作 probeTime)。 */
export function probeLabel(t: number, now: number): string {
  const day = bjMidnight(t) - bjMidnight(now);
  return (day < 0 ? "昨日 " : day > 0 ? "明日 " : "") + (t > now + 30_000 ? "未来 " : "") + clock(t);
}

/** 北京时间 时:分。 */
export function clock(t: number): string {
  const m = Math.floor(((t + BJ) % DAY + DAY) % DAY / 60_000);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
export const fracOf = (p: Period, t: number) => (t - p.from) / (p.to - p.from);
export const timeAt = (p: Period, f: number) => Math.round(p.from + (p.to - p.from) * Math.min(1, Math.max(0, f)));

/** 刻度: 画布越宽刻得越密 (缩放后按放大后的宽度算), 末尾正好是次日 0 点写 24:00。 */
export function ticks(p: Period, widthPx: number): { f: number; label: string }[] {
  const n = widthPx >= 1400 ? 24 : widthPx >= 900 ? 12 : widthPx >= 570 ? 6 : widthPx >= 310 ? 4 : 2;
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = p.from + ((p.to - p.from) * i) / n;
    return { f: i / n, label: i === n && t === bjMidnight(t) ? "24:00" : clock(t) };
  });
}

export type Part = { a: number; b: number };
/** 屏上一块: 一段或几段挨得近的连起来; parts 是原始各段 (已裁到范围内)。 */
export type Cluster = { a: number; b: number; parts: Part[] };

/** 裁到范围, 按开始排, 屏上间距 <= gapPx 的并成一块。widthPx 是整条时间轴 (含缩放) 的像素宽。 */
export function clusters(parts: Part[], p: Period, widthPx: number, gapPx = MERGE_GAP_PX): Cluster[] {
  const pxPerMs = widthPx / (p.to - p.from);
  const out: Cluster[] = [];
  for (const s of [...parts].sort((x, y) => x.a - y.a)) {
    const a = Math.max(s.a, p.from);
    const b = Math.min(s.b, p.to);
    if (b <= a && !(s.a === s.b && s.a >= p.from && s.a <= p.to)) continue;
    const part = { a, b: Math.max(a, b) };
    const last = out[out.length - 1];
    if (last && (part.a - last.b) * pxPerMs <= gapPx) {
      last.b = Math.max(last.b, part.b);
      last.parts.push(part);
    } else out.push({ a: part.a, b: part.b, parts: [part] });
  }
  return out;
}

/** 有效时长: 重叠只算一次, 空档不算。 */
export function effective(parts: Part[]): number {
  let sum = 0;
  let end = -Infinity;
  for (const s of [...parts].sort((x, y) => x.a - y.a)) {
    if (s.b <= end) continue;
    sum += s.b - Math.max(s.a, end);
    end = s.b;
  }
  return sum;
}

/** 叠了几层 (#2181, 照 v1.5.6 并发深浅): 扫一遍起止, 给出同时在跑 >= min 段的各个区间与层数 n; 并发层用 min=2, 等我确认轨用 min=1。 */
export function depth(parts: Part[], min = 1): (Part & { n: number })[] {
  const edges = parts.flatMap((s) => (s.b > s.a ? [[s.a, 1] as const, [s.b, -1] as const] : [])).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: (Part & { n: number })[] = [];
  let n = 0;
  let from = 0;
  for (const [t, d] of edges) {
    if (n >= min && t > from) {
      const last = out[out.length - 1];
      if (last && last.b === from && last.n === n) last.b = t;
      else out.push({ a: from, b: t, n });
    }
    n += d;
    from = t;
  }
  return out;
}

/** 一块里的账 (#2181 分段卡): 跨度, 有效 (重叠算一次), 空档 (跨度减有效), 并发 (两段以上同时在跑的时长)。 */
export function ledger(c: Cluster): { span: number; work: number; idle: number; multi: number } {
  const work = effective(c.parts);
  const multi = depth(c.parts, 2).reduce((n, l) => n + l.b - l.a, 0);
  return { span: c.b - c.a, work, idle: Math.max(0, c.b - c.a - work), multi };
}

/** 某一时刻落在哪段 (拖到那里读的值); 没有就是空闲。 */
export const partAt = (parts: Part[], t: number): Part | undefined => parts.find((s) => s.a <= t && t <= s.b);

/** 以锚点 (占可见宽的比例 anchor) 为不动点从 z0 缩放到 z1 后, 新的滚动位置。 */
export function anchoredScroll(scroll: number, visible: number, z0: number, z1: number, anchor: number): number {
  const x = scroll + visible * anchor;
  const next = (x / z0) * z1 - visible * anchor;
  return Math.max(0, Math.min(visible * z1 - visible, next));
}

export function span(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 1) return "不到 1 分钟";
  return m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ""}`;
}
