import { flowEnded, type ViewFlowItem } from "./plugin-view-flow";

// 依赖流 (#1104) 的轨道与关系图排法, 两端同一套; 安卓照 protocol/fixtures/flow/layout.json 移植 (FlowLayout.kt)
/** 一条依赖: from 是前置, to 是后续 (to.after 里有 from)。 */
export type DepEdge = { from: string; to: string };
type FlowLike = Pick<ViewFlowItem, "id" | "state" | "after">;

/** 组内要画的边: 只认指向组内的前置, 去重去自环; ended 为假时去掉端点已结束的; 再去掉冗余的 (另有一条路能到的)。 */
export function flowEdges(items: readonly FlowLike[], ended: boolean): DepEdge[] {
  const by = new Map(items.map((t) => [t.id, t]));
  const out = new Map<string, Set<string>>(items.map((t) => [t.id, new Set<string>()]));
  for (const t of items) {
    if (!ended && flowEnded(t.state)) continue;
    for (const a of t.after ?? []) {
      const pre = by.get(a);
      if (!pre || a === t.id || (!ended && flowEnded(pre.state))) continue;
      out.get(a)!.add(t.id);
    }
  }
  const reach = (from: string, skip: string): boolean => {
    const seen = new Set<string>();
    const stack = [...out.get(from)!].filter((x) => x !== skip);
    while (stack.length) {
      const x = stack.pop()!;
      if (x === skip) return true;
      if (seen.has(x)) continue;
      seen.add(x);
      for (const y of out.get(x) ?? []) stack.push(y);
    }
    return false;
  };
  const edges: DepEdge[] = [];
  for (const t of items) for (const to of out.get(t.id)!) if (!reach(t.id, to)) edges.push({ from: t.id, to });
  return edges;
}

/** 轨道一段: pass 从上到下直穿, in 从这一列上端弯进圆圈, out 从圆圈弯到这一列下端; hot 是从可做事项出发的线 (主色)。 */
export type FlowSeg = { k: "pass" | "in" | "out"; lane: number; hot: boolean };
export type FlowRailRow = { id: string; col: number; segs: FlowSeg[] };
export type FlowRail = { cols: number; rows: FlowRailRow[] };
type Lane = { targets: Set<string>; hot: boolean };

/** 列表左侧的轨道 (像 git 提交图): 行序照给的顺序, 只画往下的边; 一对多共用一条轨道, 只等同一项的几条汇成一条。 */
export function flowRail(items: readonly FlowLike[], edges: readonly DepEdge[]): FlowRail {
  const idx = new Map(items.map((t, i) => [t.id, i]));
  const succ = new Map<string, string[]>();
  for (const e of edges) {
    const a = idx.get(e.from);
    const b = idx.get(e.to);
    if (a === undefined || b === undefined || b <= a) continue;
    succ.set(e.from, [...(succ.get(e.from) ?? []), e.to]);
  }
  const lanes: (Lane | null)[] = [];
  const free = () => {
    const i = lanes.indexOf(null);
    return i < 0 ? lanes.length : i;
  };
  let cols = 0;
  const rows = items.map((t): FlowRailRow => {
    const ins = lanes.flatMap((l, i) => (l?.targets.has(t.id) ? [i] : []));
    const col = ins.length ? Math.min(...ins) : free();
    const segs: FlowSeg[] = ins.map((lane) => ({ k: "in", lane, hot: lanes[lane]!.hot }));
    for (const i of ins) lanes[i]!.targets.delete(t.id);
    lanes.forEach((l, i) => {
      if (!l) return;
      if (l.targets.size) segs.push({ k: "pass", lane: i, hot: l.hot });
      else lanes[i] = null;
    });
    const s = succ.get(t.id) ?? [];
    if (s.length) {
      const hot = t.state === "next";
      const same = s.length === 1 ? lanes.findIndex((l) => l !== null && l.targets.size === 1 && l.targets.has(s[0]!)) : -1;
      const lane = same >= 0 ? same : lanes[col] ? free() : col;
      if (same >= 0) lanes[same]!.hot ||= hot;
      else lanes[lane] = { targets: new Set(s), hot };
      segs.push({ k: "out", lane, hot: lanes[lane]!.hot });
    }
    cols = Math.max(cols, col + 1, ...segs.map((g) => g.lane + 1));
    return { id: t.id, col, segs };
  });
  return { cols, rows };
}

export type DepBox = { id: string; layer: number; x: number; y: number; w: number; h: number };
export type DepPath = DepEdge & { pts: [number, number][] };
export type DepGraph = { nodes: DepBox[]; edges: DepPath[]; width: number; height: number };
/** 关系图尺寸: 电脑从左到右 (h), 手机从上到下 (v); 节点宽高, 层距, 同层间距。 */
export type DepGraphOpt = { dir: "h" | "v"; w: number; h: number; gapLayer: number; gapNode: number };
export const FLOW_GRAPH_DESK: DepGraphOpt = { dir: "h", w: 184, h: 60, gapLayer: 72, gapNode: 28 };
export const FLOW_GRAPH_PHONE: DepGraphOpt = { dir: "v", w: 128, h: 60, gapLayer: 56, gapNode: 20 };
const SWEEPS = 4;

/** 分层布局: 没有前置的在第一层, 每项排在它最远的前置后一层; 跨层的边经过占位点, 不穿节点; 层内按重心排, 减少交叉。 */
export function flowGraph(items: readonly { id: string }[], edges: readonly DepEdge[], o: DepGraphOpt): DepGraph {
  const ids = items.map((t) => t.id);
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
  const layers: string[][] = [];
  const put = (id: string, l: number) => (layers[l] ??= []).push(id);
  ids.forEach((id) => put(id, layer.get(id)!));
  // 跨层的边拆成每层一个占位点
  const chains: { e: DepEdge; via: string[] }[] = [];
  const up = new Map<string, string[]>();
  const link = (a: string, b: string) => up.set(b, [...(up.get(b) ?? []), a]);
  for (const e of edges) {
    const a = layer.get(e.from);
    const b = layer.get(e.to);
    if (a === undefined || b === undefined || b <= a) continue;
    const via: string[] = [];
    let prev = e.from;
    for (let l = a + 1; l < b; l++) {
      const d = `\u0000${e.from}\u0000${e.to}\u0000${l}`;
      put(d, l);
      layer.set(d, l);
      via.push(d);
      link(prev, d);
      prev = d;
    }
    link(prev, e.to);
    chains.push({ e, via });
  }
  const down = new Map<string, string[]>();
  for (const [b, as] of up) for (const a of as) down.set(a, [...(down.get(a) ?? []), b]);
  const pos = new Map<string, number>();
  const index = () => layers.forEach((l) => l.forEach((id, i) => pos.set(id, i)));
  index();
  const bary = (id: string, nb: Map<string, string[]>) => {
    const xs = (nb.get(id) ?? []).map((n) => pos.get(n)!);
    return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : pos.get(id)!;
  };
  for (let s = 0; s < SWEEPS; s++) {
    const nb = s % 2 === 0 ? up : down;
    const order = s % 2 === 0 ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const l of order) {
      const key = new Map(l.map((id) => [id, bary(id, nb)]));
      l.sort((a, b) => key.get(a)! - key.get(b)! || pos.get(a)! - pos.get(b)!);
      l.forEach((id, i) => pos.set(id, i));
    }
  }
  const along = o.dir === "h" ? o.w : o.h;
  const across = o.dir === "h" ? o.h : o.w;
  const widest = Math.max(1, ...layers.map((l) => l.length));
  const span = widest * across + (widest - 1) * o.gapNode;
  const at = new Map<string, [number, number]>();
  layers.forEach((l, li) => {
    const own = l.length * across + (l.length - 1) * o.gapNode;
    l.forEach((id, i) => {
      const a = li * (along + o.gapLayer);
      const c = (span - own) / 2 + i * (across + o.gapNode);
      at.set(id, o.dir === "h" ? [a, c] : [c, a]);
    });
  });
  const nodes: DepBox[] = ids.map((id) => {
    const [x, y] = at.get(id)!;
    return { id, layer: layer.get(id)!, x, y, w: o.w, h: o.h };
  });
  const centre = (id: string): [number, number] => {
    const [x, y] = at.get(id)!;
    return [x + o.w / 2, y + o.h / 2];
  };
  const paths = chains.map(({ e, via }): DepPath => {
    const [fx, fy] = centre(e.from);
    const [tx, ty] = centre(e.to);
    const start: [number, number] = o.dir === "h" ? [fx + o.w / 2, fy] : [fx, fy + o.h / 2];
    const end: [number, number] = o.dir === "h" ? [tx - o.w / 2, ty] : [tx, ty - o.h / 2];
    return { ...e, pts: [start, ...via.map(centre), end] };
  });
  const layersN = Math.max(1, layers.length);
  const length = layersN * along + (layersN - 1) * o.gapLayer;
  return { nodes, edges: paths, width: o.dir === "h" ? length : span, height: o.dir === "h" ? span : length };
}

/** 加一条依赖 from → to 会不会成环: 会就返回环上的 id (从 to 顺着后续走回 from), 不会返回 null。 */
export function flowCycle(items: readonly Pick<FlowLike, "id" | "after">[], from: string, to: string): string[] | null {
  if (from === to) return [from];
  const next = new Map<string, string[]>();
  for (const t of items) for (const a of t.after ?? []) next.set(a, [...(next.get(a) ?? []), t.id]);
  const seen = new Set<string>([to]);
  const path: string[] = [to];
  const dfs = (cur: string): boolean => {
    for (const n of next.get(cur) ?? []) {
      if (n === from) return path.push(n), true;
      if (seen.has(n)) continue;
      seen.add(n);
      path.push(n);
      if (dfs(n)) return true;
      path.pop();
    }
    return false;
  };
  return dfs(to) ? path : null;
}

/** 选中一项时亮起的前后链: 它所有的前置与后续 (含间接的), 连同它自己。 */
export function flowChain(edges: readonly DepEdge[], id: string): Set<string> {
  const out = new Set<string>([id]);
  const walk = (k: "from" | "to") => {
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const e of edges) {
        const [a, b] = k === "to" ? [e.from, e.to] : [e.to, e.from];
        if (a === cur && !out.has(b)) out.add(b), stack.push(b);
      }
    }
  };
  walk("to");
  walk("from");
  return out;
}
