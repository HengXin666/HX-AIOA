import type { MetroLeg, MetroPlan } from "@hx-aioa/protocol";
import type { Arrival, ArrivalProvider } from "./arrivals";
import { SEC } from "./constants";
import type { Network, Node, Station } from "./network";

/** 算出来的一段: 在 board 上车, 沿同一走向坐到 alight。 */
export type RawLeg = { board: Node; alight: Node };
export type Route = { legs: RawLeg[]; costSec: number };

const keyOf = (n: Node) => `${n.p}:${n.d}:${n.k}`;

// 小顶堆, 节点几百个, 够用
class Heap {
  private a: [number, Node][] = [];
  push(c: number, n: Node): void {
    this.a.push([c, n]);
    this.a.sort((x, y) => x[0] - y[0]);
  }
  pop(): [number, Node] | undefined {
    return this.a.shift();
  }
}

/**
 * 站到站的最快走法 (Dijkstra, 节点是走向上的停靠): 坐车按区间秒数, 换乘按步行秒数加期望等车,
 * 起点按期望等车。等车来自到站数据源, 实时数据源接上后算路自动跟着变。
 */
export function search(net: Network, arr: ArrivalProvider, from: Station, to: Station, at: number): Route | null {
  const dist = new Map<string, number>();
  const prev = new Map<string, { n: Node; ride: boolean } | null>();
  const heap = new Heap();
  const relax = (n: Node, c: number, from: { n: Node; ride: boolean } | null) => {
    const k = keyOf(n);
    if (c >= (dist.get(k) ?? Infinity)) return;
    dist.set(k, c);
    prev.set(k, from);
    heap.push(c, n);
  };
  for (const n of net.nodesAt(from.i)) {
    const w = arr.expectedWait({ node: n, at });
    if (w !== null && net.rideSec(n) !== null) relax(n, w, null);
  }
  for (let top = heap.pop(); top; top = heap.pop()) {
    const [c, n] = top;
    if (c > (dist.get(keyOf(n)) ?? Infinity)) continue;
    const st = net.stationOf(n);
    if (st === to.i) return { legs: unwind(prev, n), costSec: c };
    const ride = net.rideSec(n);
    if (ride !== null) relax({ ...n, k: n.k + 1 }, c + ride, { n, ride: true });
    for (const m of net.nodesAt(st)) {
      if (m.p === n.p || net.rideSec(m) === null) continue;
      const w = arr.expectedWait({ node: m, at: at + c * SEC });
      if (w !== null) relax(m, c + net.transferSec + w, { n, ride: false });
    }
  }
  return null;
}

// 从终点倒推, 把同一走向上连续的坐车合成一段
function unwind(prev: Map<string, { n: Node; ride: boolean } | null>, end: Node): RawLeg[] {
  const legs: RawLeg[] = [];
  let alight = end;
  let cur = end;
  for (let step = prev.get(keyOf(cur)); ; step = prev.get(keyOf(cur))) {
    if (!step || !step.ride) {
      legs.unshift({ board: cur, alight });
      if (!step) break;
      alight = step.n;
    }
    if (step) cur = step.n;
  }
  return legs;
}

/**
 * 把一条走法排上时刻: 每段问一次到站数据源, 上一段下车加换乘步行后再等下一班。没车 (末班已过) 返回 null。
 * firstTrain 给了就是第一段坐哪一班 (列几班可选时用), 不再问数据源。
 */
export async function schedule(net: Network, arr: ArrivalProvider, route: Route, depart: number, firstTrain?: Arrival): Promise<MetroPlan | null> {
  const legs: MetroLeg[] = [];
  let t = depart;
  for (const [i, l] of route.legs.entries()) {
    if (i > 0) t += net.transferSec * SEC;
    const next = i === 0 && firstTrain ? firstTrain : (await arr.next({ node: l.board, at: t }, 1))[0];
    if (!next) return null;
    let ride = 0;
    for (let k = l.board.k; k < l.alight.k; k++) ride += net.rideSec({ ...l.board, k }) ?? 0;
    const line = net.lineOf(l.board.p);
    legs.push({
      line: line.id,
      lineName: line.name,
      from: net.stations[net.stationOf(l.board)]!.name,
      to: net.stations[net.stationOf(l.alight)]!.name,
      toward: net.terminal(l.board).name,
      stops: l.alight.k - l.board.k,
      board: next.at,
      alight: next.at + ride * SEC,
      confidence: next.confidence,
    });
    t = next.at + ride * SEC;
  }
  const first = legs[0];
  const last = legs[legs.length - 1];
  if (!first || !last) return null;
  return { from: first.from, to: last.to, depart, arrive: last.alight, legs };
}

/** 沿途车站 (车站下标, 起点到终点, 换乘站只算一次) 与预计到每站的时刻; 换乘站记的是到达时刻。 */
export function stationsAlong(net: Network, route: Route, p: MetroPlan): { path: number[]; times: number[] } {
  const path: number[] = [];
  const times: number[] = [];
  route.legs.forEach((l, i) => {
    let t = p.legs[i]!.board;
    for (let k = l.board.k; k <= l.alight.k; k++) {
      if (k > l.board.k) t += (net.rideSec({ ...l.board, k: k - 1 }) ?? 0) * SEC;
      const s = net.stationOf({ ...l.board, k });
      if (path[path.length - 1] === s) continue;
      path.push(s);
      times.push(k === l.board.k ? p.legs[i]!.board : t);
    }
  });
  return { path, times };
}

export type Planned = { plan: MetroPlan; path: number[]; times: number[] };

/** 一步到位: 找走法再排时刻, 一并给出沿途车站与预计时刻。 */
export async function plan(net: Network, arr: ArrivalProvider, from: Station, to: Station, depart: number): Promise<Planned | null> {
  return (await plans(net, arr, from, to, depart, 1))[0] ?? null;
}

/**
 * 接下来能坐的 n 班 (同一走法, 第一段依次坐第 1, 2, 3 班, 换乘段各自再等车), 每班都给到终点的时刻。
 * depart 是最早能到起点站台的时刻; 没车返回空数组, 末班前不够 n 班就少给。
 */
export async function plans(net: Network, arr: ArrivalProvider, from: Station, to: Station, depart: number, n = 3): Promise<Planned[]> {
  if (from.i === to.i) return [];
  const r = search(net, arr, from, to, depart);
  if (!r) return [];
  const firsts = await arr.next({ node: r.legs[0]!.board, at: depart }, n);
  const out: Planned[] = [];
  for (const f of firsts) {
    const p = await schedule(net, arr, r, depart, f);
    if (p) out.push({ plan: p, ...stationsAlong(net, r, p) });
  }
  return out;
}

/** 已经在车上 (第一段在 board 时刻上的车): 按这个上车时刻重排全程。 */
export async function boarded(net: Network, arr: ArrivalProvider, from: Station, to: Station, board: number): Promise<Planned | null> {
  const r = search(net, arr, from, to, board);
  if (!r) return null;
  const p = await schedule(net, arr, r, board, { at: board, confidence: "estimate" });
  return p ? { plan: p, ...stationsAlong(net, r, p) } : null;
}
