import { flowEnded, type ViewFlowItem } from "./plugin-view-flow";

// 依赖流 (#1104) 的边与轨道排法, 两端同一套; 安卓照 protocol/fixtures/flow/layout.json 移植 (HX-UI-KT FlowLayout.kt); 关系图排法在 flow-graph.ts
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
