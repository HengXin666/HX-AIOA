import type { CfSqlGap, CfSqlPart, CfSqlRow, CfTapeBack, CfTapeEntry } from "@hx-aioa/protocol";
import { SEP } from "./sql-meter-hours";

// 计量流水 (#1749): 每个入口并入当天那份时, 它这次的增量 (次数, 行读写, 墙钟毫秒) 再攒一份写进 Workers Analytics Engine (WAE)。
// 边缘缓存两格都丢的冷唤醒只能从库里接, 上次落库到这次唤醒之间的计量没了 (丢段, gaps); 出报表时按丢段时间窗查 WAE, 把这段按入口补回。
// WAE 写点不占 DO 行读写 (免费 100,000 点/天), 落库次数不变, 不加轮询; 补回只在有人跑 ctx cf 时查一次。

/** 一点最多放几个入口: 1 个时刻 + 每入口 4 个数 (次数, 读, 写, 毫秒), WAE 一点最多 20 个数。 */
export const TAPE_PER_POINT = 4;
/** 批里行读写累计到这么多就写一点: 丢段里没来得及写进流水的尾巴每段最多这么多行。 */
export const TAPE_ROWS = 500;
export const TAPE_DATASET = "hx_aioa_meter";
// 主 Hub 计量实例名为空串, 流水里记成 hub
export const TAPE_MAIN = "hub";
const ENTRY_MAX = 200;
const ROWS_MAX = 10_000;
const BACK_TOP = 8;

/** WAE 绑定里用到的那一个方法 (测试可换)。 */
export type TapeSink = { writeDataPoint(p: { indexes?: string[]; blobs?: string[]; doubles?: number[] }): void };
type Cell = { n: number; r: number; w: number; ms: number };

/** 内存里的一批增量, 按入口合并; 满了 (行数或入口数) 就写一点。 */
export class Tape {
  private cells = new Map<string, Cell>();
  private rows = 0;
  private at = 0;
  // 上次 taken 之后写了几点, 并入当天那份 (报表里看计量自己花了多少 WAE 写入)
  private points = 0;

  constructor(
    private readonly sink: TapeSink,
    readonly index: string,
    private readonly rowsMax = TAPE_ROWS,
  ) {}

  /** 并入时调 (#1749): 这次并入的语句行, 入口次数, 墙钟毫秒按入口进批 (计量自己的 meter 入口也进); 返回上次以来写了几点。 */
  merge(rows: CfSqlRow[], hits: Map<string, number>, ms: Map<string, number>, at: number): number {
    const by = new Map<string, Cell>();
    const cell = (e: string) => by.get(e) ?? by.set(e, { n: 0, r: 0, w: 0, ms: 0 }).get(e)!;
    for (const r of rows) ((cell(r.entry).r += r.r), (cell(r.entry).w += r.w));
    for (const [e, n] of hits) cell(e).n += n;
    for (const [e, x] of ms) cell(e).ms += x;
    for (const [e, d] of by) this.add(e, d, at);
    return this.taken();
  }

  /** 这个入口这一次的增量, at 为并入时刻 (与当天那份的 at 同一个数)。 */
  add(entry: string, d: Cell, at: number): void {
    if (!d.n && !d.r && !d.w && !d.ms) return;
    const c = this.cells.get(entry) ?? this.cells.set(entry, { n: 0, r: 0, w: 0, ms: 0 }).get(entry)!;
    c.n += d.n;
    c.r += d.r;
    c.w += d.w;
    c.ms += d.ms;
    this.rows += d.r + d.w;
    this.at = at;
  }

  /** 取走上次以来写的点数。 */
  taken(): number {
    const n = this.points;
    this.points = 0;
    return n;
  }

  /** 满了才写: 行读写到 rowsMax, 或入口凑满一点。 */
  maybe(): void {
    if (this.rows >= this.rowsMax || this.cells.size >= TAPE_PER_POINT) this.flush();
  }

  /** 全写掉 (落库前调: 落库那一刻之前的增量都已在库里那份, 流水里时刻都不晚于它, 补回时不会重复算)。 */
  flush(): void {
    const all = [...this.cells];
    this.cells.clear();
    this.rows = 0;
    for (let i = 0; i < all.length; i += TAPE_PER_POINT) {
      const part = all.slice(i, i + TAPE_PER_POINT);
      try {
        this.sink.writeDataPoint({ indexes: [this.index], blobs: part.map(([e]) => e), doubles: [this.at, ...part.flatMap(([, c]) => [c.n, c.r, c.w, Math.round(c.ms)])] });
        this.points += 1;
      } catch (e) {
        console.error("SQL 计量流水写入失败:", e);
      }
    }
  }
}

/** 内存累计 (键 入口 SEP 语句 SEP 插件) 摊成语句行。 */
export function snapshotOf(acc: Map<string, { n: number; r: number; w: number; ret: number }>): CfSqlRow[] {
  return [...acc].map(([k, a]) => {
    const [entry = "", stmt = "", plugin = ""] = k.split(SEP);
    return { entry, stmt, n: a.n, r: a.r, w: a.w, ret: a.ret, ...(plugin ? { plugin } : {}) };
  });
}

/** 流水里的实例名: 主 Hub 为 hub, 其他用计量包的实例名。 */
export const tapeIndex = (instance: string) => instance || TAPE_MAIN;

type Row = Record<string, string | number>;
const sqlStr = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

/** 一次查完所有实例的所有丢段: 流水时刻落在 (from, to) 里的点, from 是库里那份的并入时刻, to 是冷唤醒时刻。 */
export function tapeSql(want: { index: string; gaps: CfSqlGap[] }[]): string {
  const cond = want.flatMap((x) => x.gaps.map((g) => `(index1 = ${sqlStr(x.index)} AND double1 > ${Math.floor(g.from)} AND double1 < ${Math.ceil(g.to)})`));
  const cols = ["index1", "double1", "_sample_interval", ...Array.from({ length: TAPE_PER_POINT }, (_, i) => `blob${i + 1}`), ...Array.from({ length: TAPE_PER_POINT * 4 }, (_, i) => `double${i + 2}`)];
  return `SELECT ${cols.join(", ")} FROM ${TAPE_DATASET} WHERE ${cond.join(" OR ")} LIMIT ${ROWS_MAX} FORMAT JSON`;
}

/** 查回来的点按实例, 按小时, 按入口加起来; 带采样的按 _sample_interval 放大。 */
export function tapeFold(rows: Row[], hourMs = 3_600_000): Map<string, CfTapeBack> {
  const out = new Map<string, CfTapeBack>();
  for (const x of rows) {
    const index = String(x.index1 ?? "");
    const at = Number(x.double1 ?? 0);
    const k = Number(x._sample_interval ?? 1) || 1;
    const back = out.get(index) ?? out.set(index, { points: 0, r: 0, w: 0, ms: 0, hours: {}, by: [] }).get(index)!;
    back.points += 1;
    const h = String(Math.floor(at / hourMs) * hourMs);
    const hour = (back.hours[h] ??= { r: 0, w: 0 });
    for (let i = 0; i < TAPE_PER_POINT; i++) {
      const entry = String(x[`blob${i + 1}`] ?? "");
      if (!entry) continue;
      const num = (j: number) => Number(x[`double${2 + i * 4 + j}`] ?? 0) * k;
      const d: CfTapeEntry = { entry, n: num(0), r: num(1), w: num(2), ms: num(3) };
      back.r += d.r;
      back.w += d.w;
      back.ms += d.ms;
      hour.r += d.r;
      hour.w += d.w;
      const o = back.by.find((b) => b.entry === entry);
      if (o) ((o.n += d.n), (o.r += d.r), (o.w += d.w), (o.ms += d.ms));
      else if (back.by.length < ENTRY_MAX) back.by.push(d);
    }
  }
  for (const b of out.values()) b.by.sort((a, c) => c.r - a.r || c.w - a.w);
  return out;
}

export type TapeQuery = (sql: string) => Promise<Row[]>;

/** WAE SQL API (要 Account Analytics 读权限, 与 CF 额度页同一把令牌)。 */
export function waeQuery(env: { CF_API_TOKEN?: string; CF_ACCOUNT_ID?: string }): TapeQuery | undefined {
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) return undefined;
  return async (sql) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/analytics_engine/sql`, { method: "POST", headers: { authorization: `Bearer ${env.CF_API_TOKEN}` }, body: sql });
    if (!res.ok) throw new Error(`WAE 查询 ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return ((await res.json()) as { data?: Row[] }).data ?? [];
  };
}

/** 给有丢段且带流水名的实例补回 (#1749): 每个实例一份 tapeBack; 查不到不影响报表, 原因记 tapeError。 */
export async function tapeBack(parts: CfSqlPart[], query: TapeQuery | undefined): Promise<{ parts: CfSqlPart[]; error?: string }> {
  const want = parts.filter((p) => p.tape && p.gaps?.length).map((p) => ({ index: p.tape!, gaps: p.gaps! }));
  if (!want.length || !query) return { parts };
  try {
    const got = tapeFold(await query(tapeSql(want)));
    return { parts: parts.map((p) => (p.tape && got.has(p.tape) ? { ...p, tapeBack: got.get(p.tape)! } : p)) };
  } catch (e) {
    return { parts, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 流水补回按入口 (#1749): 可比已结算小时里各实例补回的入口相加, 非主 Hub 带 [实例] 前缀, 前几名。 */
export function backBy(parts: CfSqlPart[], from: number, to: number, main: string): CfTapeEntry[] {
  const m = new Map<string, CfTapeEntry>();
  for (const p of parts) {
    const b = p.tapeBack;
    if (!b) continue;
    const inWin = Object.keys(b.hours).some((h) => Number(h) >= from && Number(h) < to);
    if (!inWin) continue;
    for (const x of b.by) {
      const entry = p.name === main ? x.entry : `[${p.name}] ${x.entry}`;
      const o = m.get(entry) ?? m.set(entry, { entry, n: 0, r: 0, w: 0, ms: 0 }).get(entry)!;
      ((o.n += x.n), (o.r += x.r), (o.w += x.w), (o.ms += x.ms));
    }
  }
  return [...m.values()].sort((a, b) => b.r - a.r || b.w - a.w).slice(0, BACK_TOP);
}
