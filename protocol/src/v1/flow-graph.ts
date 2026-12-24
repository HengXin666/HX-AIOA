import type { DepEdge } from "./flow-layout";

// 依赖流关系图的排法 (#1104 重做), 照 NextTodo 的 ELK Layered 参数: 分层 LONGEST_PATH_SOURCE (可做的都在第一层), 层内交叉最少,
// 节点放置照 NETWORK_SIMPLEX 的目标 (边两端的端口尽量对齐, 长边最直), 一个节点的多条边分开端口, 曲线经占位点绕开节点;
// 安卓照 protocol/fixtures/flow/layout.json 移植 (kit/FlowGraphLayout.kt)

export type DepBox = { id: string; layer: number; x: number; y: number; w: number; h: number };
export type DepPath = DepEdge & { pts: [number, number][] };
export type DepGraph = { nodes: DepBox[]; edges: DepPath[]; width: number; height: number };
/** 关系图尺寸: 电脑从左到右 (h), 手机从上到下 (v); 节点宽高, 层距, 同层节点间距。 */
export type DepGraphOpt = { dir: "h" | "v"; w: number; h: number; gapLayer: number; gapNode: number };
// NextTodo graph-layout.ts: 电脑 nodeNode 16 / 层距 64, 手机 12 / 44; 节点电脑 184 x 60, 手机宽按屏幕 104 到 146
export const FLOW_GRAPH_DESK: DepGraphOpt = { dir: "h", w: 184, h: 60, gapLayer: 64, gapNode: 16 };
export const FLOW_GRAPH_PHONE: DepGraphOpt = { dir: "v", w: 128, h: 60, gapLayer: 44, gapNode: 12 };
const PHONE_W_MIN = 104;
const PHONE_W_MAX = 146;
const PHONE_SIDE = 48;
// 边与节点, 边与边的间距 (ELK spacing.edgeNode / edgeEdge 默认 10)
const GAP_EDGE = 10;
const SWEEPS = 8;
const ROUNDS = 6;
// 占位点 (长边经过的点) 的权重: 比节点大, 长边先拉直; 边的权重同 ELK NETWORK_SIMPLEX: 两端都是事项 1, 一端占位点 2, 两端占位点 8
const DUMMY_WEIGHT = 8;
const HOP_WEIGHT = [1, 2, 8];
const FREE_WEIGHT = 0.01;

/** 手机节点宽: 最宽一层 n 个并排正好放下, 夹在 104 到 146 之间 (NextTodo Graph.tsx)。 */
export function flowPhoneWidth(screen: number, n: number): number {
  return Math.floor(Math.max(PHONE_W_MIN, Math.min(PHONE_W_MAX, (screen - PHONE_SIDE - (n - 1) * FLOW_GRAPH_PHONE.gapNode) / n)));
}

/** 分层: 没有前置的在第一层, 每项排在它最远的前置后一层。 */
function layersOf(ids: string[], edges: readonly DepEdge[]): Map<string, number> {
  const preds = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of edges) if (preds.has(e.to) && preds.has(e.from)) preds.get(e.to)!.push(e.from);
  const layer = new Map<string, number>();
  const depth = (id: string, guard: Set<string>): number => {
    const known = layer.get(id);
    if (known !== undefined) return known;
    if (guard.has(id)) return 0;
    guard.add(id);
    const d = Math.max(-1, ...preds.get(id)!.map((p) => depth(p, guard))) + 1;
    guard.delete(id);
    layer.set(id, d);
    return d;
  };
  ids.forEach((id) => depth(id, new Set()));
  return layer;
}

/** 最宽一层并排几项 (只数事项), 定手机节点宽。 */
export function flowWidest(items: readonly { id: string }[], edges: readonly DepEdge[]): number {
  const layer = layersOf(items.map((t) => t.id), edges);
  const count = new Map<number, number>();
  for (const l of layer.values()) count.set(l, (count.get(l) ?? 0) + 1);
  return Math.max(1, ...count.values());
}

type Hop = { a: string; b: string; e: number };
const round = (v: number) => Math.floor(v * 10 + 0.5) / 10;

/** 相邻两层之间的交叉数。 */
function crossings(upper: string[], lower: string[], hops: Hop[], pos: Map<string, number>): number {
  const set = new Set(lower);
  const hs = hops.filter((h) => set.has(h.b) && upper.includes(h.a)).map((h) => [pos.get(h.a)!, pos.get(h.b)!] as const);
  let n = 0;
  for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) if ((hs[i]![0] - hs[j]![0]) * (hs[i]![1] - hs[j]![1]) < 0) n++;
  return n;
}

/** 加权保序回归 (PAV): 让 x 尽量靠近 want, 同时守住先后与间距 sep[i] (第 i 项与前一项)。 */
function place(want: number[], weight: number[], sep: number[]): number[] {
  const shift: number[] = [];
  want.forEach((_, i) => shift.push(i ? shift[i - 1]! + sep[i]! : 0));
  const blocks: { w: number; wt: number; n: number }[] = [];
  want.forEach((d, i) => {
    blocks.push({ w: weight[i]!, wt: weight[i]! * (d - shift[i]!), n: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1]!;
      const a = blocks[blocks.length - 2]!;
      if (a.wt / a.w <= b.wt / b.w) break;
      blocks.splice(blocks.length - 2, 2, { w: a.w + b.w, wt: a.wt + b.wt, n: a.n + b.n });
    }
  });
  const out: number[] = [];
  for (const b of blocks) for (let k = 0; k < b.n; k++) out.push(b.wt / b.w + shift[out.length]!);
  return out;
}

/** 加权中位数: 按值排好, 累计权重刚过一半的那个; 正好一半时取它与下一个的中点。 */
function median(xs: [number, number][]): number {
  const s = [...xs].sort((a, b) => a[0] - b[0]);
  const total = s.reduce((t, [, w]) => t + w, 0);
  let acc = 0;
  for (let i = 0; i < s.length; i++) {
    acc += s[i]![1];
    if (acc * 2 > total) return s[i]![0];
    if (acc * 2 === total) return (s[i]![0] + s[i + 1]![0]) / 2;
  }
  return s[s.length - 1]![0];
}

/** 分层布局; 跨层的边每层一个占位点; 层内按重心排并留交叉最少的一次; 节点放置让边两端端口对齐; 多条边分开端口。 */
export function flowGraph(items: readonly { id: string }[], edges: readonly DepEdge[], o: DepGraphOpt): DepGraph {
  const ids = items.map((t) => t.id);
  const real = new Set(ids);
  const es = edges.filter((e) => real.has(e.from) && real.has(e.to));
  const layer = layersOf(ids, es);
  const layers: string[][] = [];
  const put = (id: string, l: number) => (layers[l] ??= []).push(id);
  ids.forEach((id) => put(id, layer.get(id)!));
  const hops: Hop[] = [];
  const via: string[][] = es.map((e, i) => {
    const a = layer.get(e.from)!;
    const b = layer.get(e.to)!;
    const mid: string[] = [];
    let prev = e.from;
    for (let l = a + 1; l < b; l++) {
      const d = `\u0000${i}\u0000${l}`;
      put(d, l);
      layer.set(d, l);
      mid.push(d);
      hops.push({ a: prev, b: d, e: i });
      prev = d;
    }
    if (b > a) hops.push({ a: prev, b: e.to, e: i });
    return mid;
  });
  const up = new Map<string, Hop[]>();
  const down = new Map<string, Hop[]>();
  for (const h of hops) {
    up.set(h.b, [...(up.get(h.b) ?? []), h]);
    down.set(h.a, [...(down.get(h.a) ?? []), h]);
  }
  // 层内顺序: 重心法来回扫, 留交叉最少的一次
  const pos = new Map<string, number>();
  const index = () => layers.forEach((l) => l.forEach((id, i) => pos.set(id, i)));
  index();
  const total = () => layers.slice(1).reduce((s, l, i) => s + crossings(layers[i]!, l, hops, pos), 0);
  let best = layers.map((l) => [...l]);
  let least = total();
  for (let s = 0; s < SWEEPS && least > 0; s++) {
    const downward = s % 2 === 0;
    const order = downward ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const l of order) {
      const key = new Map(l.map((id) => {
        const xs = (downward ? up.get(id) ?? [] : down.get(id) ?? []).map((h) => pos.get(downward ? h.a : h.b)!);
        return [id, xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : pos.get(id)!] as const;
      }));
      l.sort((a, b) => key.get(a)! - key.get(b)! || pos.get(a)! - pos.get(b)!);
      l.forEach((id, i) => pos.set(id, i));
    }
    const n = total();
    if (n < least) (least = n), (best = layers.map((l) => [...l]));
  }
  best.forEach((l, i) => (layers[i] = l));
  index();
  // 端口: 一个节点的几条边按另一端的先后分开, 沿这一边等分
  const across = o.dir === "h" ? o.h : o.w;
  const along = o.dir === "h" ? o.w : o.h;
  const outOff = new Map<string, number>();
  const inOff = new Map<string, number>();
  const spread = (list: Hop[], end: "a" | "b", into: Map<string, number>, key: (h: Hop) => string) => {
    const sorted = [...list].sort((x, y) => pos.get(x[end])! - pos.get(y[end])! || x.e - y.e);
    sorted.forEach((h, k) => into.set(key(h), ((k + 1) / (sorted.length + 1) - 0.5) * across));
  };
  for (const id of ids) {
    spread(down.get(id) ?? [], "b", outOff, (h) => `${h.e}`);
    spread(up.get(id) ?? [], "a", inOff, (h) => `${h.e}`);
  }
  const offA = (h: Hop) => (real.has(h.a) ? outOff.get(`${h.e}`)! : 0);
  const offB = (h: Hop) => (real.has(h.b) ? inOff.get(`${h.e}`)! : 0);
  // 放置: 先按层居中排开, 再来回把每项拉到邻居端口的中位数, 占位点权重大
  const size = (id: string) => (real.has(id) ? across : 0);
  const gap = (a: string, b: string) => (real.has(a) && real.has(b) ? o.gapNode : GAP_EDGE);
  const x = new Map<string, number>();
  const extent = (l: string[]) => l.reduce((s, id, i) => s + size(id) + (i ? gap(l[i - 1]!, id) : 0), 0);
  const span = Math.max(0, ...layers.map(extent));
  for (const l of layers) {
    let at = (span - extent(l)) / 2;
    l.forEach((id, i) => {
      if (i) at += gap(l[i - 1]!, id);
      x.set(id, at + size(id) / 2);
      at += size(id);
    });
  }
  const settle = (l: string[], want: (id: string) => [number, number][]) => {
    const sep = l.map((id, i) => (i ? size(l[i - 1]!) / 2 + gap(l[i - 1]!, id) + size(id) / 2 : 0));
    const cands = l.map(want);
    if (cands.every((c) => !c.length)) return;
    // 没有邻居的项紧挨前一项 (第一项起没有的, 紧挨后一项), 不留在原处被甩开
    const target: (number | null)[] = cands.map((c) => (c.length ? median(c) : null));
    for (let i = 1; i < l.length; i++) if (target[i] === null && target[i - 1] !== null) target[i] = target[i - 1]! + sep[i]!;
    for (let i = l.length - 2; i >= 0; i--) if (target[i] === null) target[i] = target[i + 1]! - sep[i + 1]!;
    const weight = l.map((id, i) => (cands[i]!.length ? (real.has(id) ? 1 : DUMMY_WEIGHT) : FREE_WEIGHT));
    place(target as number[], weight, sep).forEach((v, i) => x.set(l[i]!, v));
  };
  const hopW = (h: Hop) => HOP_WEIGHT[(real.has(h.a) ? 0 : 1) + (real.has(h.b) ? 0 : 1)]!;
  const fromUp = (id: string) => (up.get(id) ?? []).map((h): [number, number] => [x.get(h.a)! + offA(h) - offB(h), hopW(h)]);
  const fromDown = (id: string) => (down.get(id) ?? []).map((h): [number, number] => [x.get(h.b)! + offB(h) - offA(h), hopW(h)]);
  // 先从后往前再从前往后, 最后一遍顺着前置拉直
  for (let r = 0; r < ROUNDS; r++) {
    for (const l of layers.slice(0, -1).reverse()) settle(l, fromDown);
    for (const l of layers.slice(1)) settle(l, fromUp);
  }
  const min = Math.min(...[...x].map(([id, v]) => v - size(id) / 2));
  const max = Math.max(...[...x].map(([id, v]) => v + size(id) / 2));
  const at = (id: string): [number, number] => {
    const a = layer.get(id)! * (along + o.gapLayer);
    const c = x.get(id)! - min - size(id) / 2;
    return o.dir === "h" ? [a, c] : [c, a];
  };
  const nodes: DepBox[] = ids.map((id) => {
    const [px, py] = at(id);
    return { id, layer: layer.get(id)!, x: round(px), y: round(py), w: o.w, h: o.h };
  });
  // 线: 出端口, 每个占位点进出这一层的两点 (层内直穿, 只在层间弯, 不穿节点), 入端口
  const point = (a: number, c: number): [number, number] => (o.dir === "h" ? [round(a), round(c)] : [round(c), round(a)]);
  const paths = es.flatMap((e, i): DepPath[] => {
    const first = hops.find((h) => h.e === i);
    if (!first) return [];
    const last = [...hops].reverse().find((h) => h.e === i)!;
    const la = layer.get(e.from)! * (along + o.gapLayer);
    const lb = layer.get(e.to)! * (along + o.gapLayer);
    const mids = via[i]!.flatMap((d) => {
      const s0 = layer.get(d)! * (along + o.gapLayer);
      return [point(s0, x.get(d)! - min), point(s0 + along, x.get(d)! - min)];
    });
    return [{ ...e, pts: [point(la + along, x.get(e.from)! - min + offA(first)), ...mids, point(lb, x.get(e.to)! - min + offB(last))] }];
  });
  const n = Math.max(1, layers.length);
  const length = n * along + (n - 1) * o.gapLayer;
  const width = round(max - min);
  return { nodes, edges: paths, width: o.dir === "h" ? length : width, height: o.dir === "h" ? width : length };
}

/** 选中一项时亮起的线: 两端都在它的前置一侧 (含它自己), 或都在后续一侧 (NextTodo Graph.tsx 的 lit)。 */
export function flowLit(edges: readonly DepEdge[], id: string): Set<string> {
  const walk = (k: "from" | "to") => {
    const found = new Set<string>([id]);
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const e of edges) {
        const [a, b] = k === "to" ? [e.from, e.to] : [e.to, e.from];
        if (a === cur && !found.has(b)) found.add(b), stack.push(b);
      }
    }
    return found;
  };
  const down = walk("to");
  const up = walk("from");
  return new Set(edges.filter((e) => (up.has(e.from) && up.has(e.to)) || (down.has(e.from) && down.has(e.to))).map((e) => `${e.from}>${e.to}`));
}
