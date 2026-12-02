import data from "./data/shenzhen.json";

/** tools/metro-data.mjs 生成的紧凑数据; 换城市或换来源只要产出同样的形状。 */
export type Compact = {
  v: number;
  source: string;
  at: string;
  transferSec: number;
  lines: [string, string, string][];
  stations: [string, string, number | null, number | null][];
  patterns: [number, number[], number[]][];
  // [线, 站, 往哪, 工作日首班, 末班, 休息日首班, 末班, 工作日高峰间隔, 平峰, 休息日高峰, 平峰]
  tt: [number, number, number, string, string, string, string, number, number, number, number][];
};

export type Station = { i: number; id: string; name: string; lat: number | null; lon: number | null };
export type Line = { i: number; id: string; name: string; color: string };
/** 一个走向上的一个停靠: 线路的第 p 个走向, d=0 正向 d=1 反向, 第 k 站。 */
export type Node = { p: number; d: 0 | 1; k: number };
export type Timetable = { first: [string, string]; last: [string, string]; peak: [number, number]; off: [number, number] };

const EARTH_M = 6_371_000;
const rad = (x: number) => (x * Math.PI) / 180;

/** 两点距离 (米), 球面近似, 站点级判断够用。 */
export function meters(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(h));
}

const norm = (s: string) => s.trim().replace(/站$/, "");

/** 线网: 车站, 线路, 走向, 时刻表的只读视图。 */
export class Network {
  readonly stations: Station[];
  readonly lines: Line[];
  readonly source: string;
  readonly transferSec: number;
  private readonly byName = new Map<string, Station>();
  private readonly tt = new Map<string, Timetable>();
  private readonly atStation = new Map<number, Node[]>();

  constructor(private readonly c: Compact) {
    this.source = c.source;
    this.transferSec = c.transferSec;
    this.stations = c.stations.map(([id, name, lat, lon], i) => ({ i, id, name, lat, lon }));
    this.lines = c.lines.map(([id, name, color], i) => ({ i, id, name, color }));
    for (const s of this.stations) this.byName.set(norm(s.name), s);
    for (const [li, si, di, f1, l1, f2, l2, p1, o1, p2, o2] of c.tt) this.tt.set(`${li}:${si}:${di}`, { first: [f1, f2], last: [l1, l2], peak: [p1, p2], off: [o1, o2] });
    // 反向的第 k 站是正向的倒数第 k 站
    c.patterns.forEach(([, st], p) =>
      st.forEach((s, k) => {
        const list = this.atStation.get(s) ?? [];
        list.push({ p, d: 0, k }, { p, d: 1, k: st.length - 1 - k });
        this.atStation.set(s, list);
      }),
    );
  }

  /** 按站名找车站 ("车公庙" 与 "车公庙站" 都行)。 */
  station(name: string): Station | null {
    return this.byName.get(norm(name)) ?? null;
  }

  /** 名字里含这几个字的车站, 给站名写错时提示。 */
  suggest(name: string, n = 3): string[] {
    const key = norm(name);
    if (!key) return [];
    return this.stations.filter((s) => norm(s.name).includes(key) || key.includes(norm(s.name))).slice(0, n).map((s) => s.name);
  }

  nodesAt(station: number): Node[] {
    return this.atStation.get(station) ?? [];
  }

  /** 走向 p 上第 k 站的车站下标; d=1 时从另一头数。 */
  stationOf(n: Node): number {
    const st = this.c.patterns[n.p]![1];
    return n.d === 0 ? st[n.k]! : st[st.length - 1 - n.k]!;
  }

  size(p: number): number {
    return this.c.patterns[p]![1].length;
  }

  lineOf(p: number): Line {
    return this.lines[this.c.patterns[p]![0]]!;
  }

  /** 从 n 坐到下一站要几秒; 已是终点返回 null。 */
  rideSec(n: Node): number | null {
    const seg = this.c.patterns[n.p]![2];
    if (n.k >= seg.length) return null;
    return n.d === 0 ? seg[n.k]! : seg[seg.length - 1 - n.k]!;
  }

  /** 这个方向的终点站。 */
  terminal(n: Node): Station {
    return this.stations[this.stationOf({ ...n, k: this.size(n.p) - 1 })]!;
  }

  /** 这个停靠这个方向的时刻表: 先按终点找, 再找终点在前方的 (短线), 都没有返回 null。 */
  timetable(n: Node): Timetable | null {
    const line = this.c.patterns[n.p]![0];
    const at = this.stationOf(n);
    const exact = this.tt.get(`${line}:${at}:${this.terminal(n).i}`);
    if (exact) return exact;
    for (let k = this.size(n.p) - 1; k > n.k; k--) {
      const hit = this.tt.get(`${line}:${at}:${this.stationOf({ ...n, k })}`);
      if (hit) return hit;
    }
    return null;
  }
}

let shared: Network | null = null;

/** 打包进部署的深圳线网, 第一次用到才解析。 */
export function shenzhen(): Network {
  shared ??= new Network(data as Compact);
  return shared;
}
