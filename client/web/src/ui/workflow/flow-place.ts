import { FLOW_KINDS, type FlowNodeType, type FlowPin } from "@hx-aioa/protocol";
import { boxesOverlap, nodeBox, type BlueprintGraph, type Box, type Registry } from "@hx/ui/blueprint";

// 编排器 (#819) 加节点放哪 (纯逻辑, 自测 flow-place.check.ts): 点一下放在选中节点后面并接上它的空出口, 没选放视口中央; 拖进来放松手处; 都往下躲开已有节点
export const PLACE_GAP = 72;
const STEP = 24;
const TRIES = 30;
// 拖进来时让松手点落在节点头的左上角附近, 不是节点的左上角
export const DROP_OFFSET = { x: 24, y: 14 };

export type Place = { at: [number, number]; from?: FlowPin };
type Pt = { x: number; y: number };

const boxAt = (reg: Registry, type: FlowNodeType, p: Pt): Box => nodeBox({ id: "new", type, x: p.x, y: p.y }, reg);

/** 从 p 起往下挪, 直到不压任何已有节点。 */
export function clearSpot(g: BlueprintGraph, reg: Registry, type: FlowNodeType, p: Pt): Pt {
  const boxes = g.nodes.map((n) => nodeBox(n, reg, g));
  let cur = { x: Math.round(p.x), y: Math.round(p.y) };
  for (let i = 0; i < TRIES; i++) {
    const b = boxAt(reg, type, cur);
    const hit = boxes.find((x) => boxesOverlap(b, x));
    if (!hit) return cur;
    cur = { x: cur.x, y: hit.y + hit.h + STEP };
  }
  return cur;
}

/** 节点第一个还没连线的出口; 都连了或没有出口返回 undefined。 */
export function freeOut(g: BlueprintGraph, id: string): string | undefined {
  const n = g.nodes.find((x) => x.id === id);
  if (!n || !(n.type in FLOW_KINDS)) return undefined;
  return (FLOW_KINDS[n.type as FlowNodeType].outs as readonly string[]).find((pin) => !g.edges.some((e) => e.from.node === id && e.from.pin === pin));
}

/** 点一下加: 只选了一个节点就放它右边 (有空出口时接上), 否则放在视口中央 center (图坐标)。 */
export function placeClick(g: BlueprintGraph, reg: Registry, type: FlowNodeType, selected: readonly string[], center: Pt): Place {
  const sel = selected.length === 1 ? g.nodes.find((n) => n.id === selected[0]) : undefined;
  if (sel) {
    const b = nodeBox(sel, reg, g);
    const at = clearSpot(g, reg, type, { x: b.x + b.w + PLACE_GAP, y: b.y });
    const pin = FLOW_KINDS[type].input ? freeOut(g, sel.id) : undefined;
    return { at: [at.x, at.y], ...(pin ? { from: { node: sel.id, pin } } : {}) };
  }
  const size = boxAt(reg, type, { x: 0, y: 0 });
  const at = clearSpot(g, reg, type, { x: center.x - size.w / 2, y: center.y - size.h / 2 });
  return { at: [at.x, at.y] };
}

/** 拖进来: 松手点 drop (图坐标) 放节点头, 压到已有节点就往下挪。 */
export function placeDrop(g: BlueprintGraph, reg: Registry, type: FlowNodeType, drop: Pt): Place {
  const at = clearSpot(g, reg, type, { x: drop.x - DROP_OFFSET.x, y: drop.y - DROP_OFFSET.y });
  return { at: [at.x, at.y] };
}

/** 一个新节点 id: 图里没有的 n<序号>。 */
export function freshId(g: BlueprintGraph): string {
  for (let i = g.nodes.length + 1; ; i++) if (!g.nodes.some((n) => n.id === `n${i}`)) return `n${i}`;
}
