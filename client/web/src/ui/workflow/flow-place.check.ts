// 编排器加节点放哪的自测 (#819): node --import tsx client/web/src/ui/workflow/flow-place.check.ts
import { boxesOverlap, nodeBox, type BlueprintGraph } from "@hx/ui/blueprint";
import { flowRegistry } from "./flow-model";
import { freshId, placeClick, placeDrop, PLACE_GAP } from "./flow-place";

let n = 0;
const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(what);
  n++;
};
const reg = flowRegistry([]);
const g: BlueprintGraph = {
  nodes: [
    { id: "trigger", type: "wf.trigger", x: 0, y: 0 },
    { id: "a", type: "wf.agent", x: 400, y: 0 },
  ],
  edges: [{ id: "e1", from: { node: "trigger", pin: "then" }, to: { node: "a", pin: "in" } }],
} as BlueprintGraph;
const overlaps = (at: [number, number]) => g.nodes.some((x) => boxesOverlap(nodeBox({ id: "new", type: "wf.post", x: at[0], y: at[1] }, reg), nodeBox(x, reg, g)));

const after = placeClick(g, reg, "wf.post", ["a"], { x: 0, y: 0 });
const ab = nodeBox(g.nodes[1]!, reg, g);
ok(after.at[0] === ab.x + ab.w + PLACE_GAP && after.at[1] === 0, "选中 Agent: 放在它右边同一行");
ok(after.from?.node === "a" && after.from.pin === "then", "接上它空着的出口");
const full = placeClick(g, reg, "wf.post", ["trigger"], { x: 0, y: 0 });
ok(!full.from, "出口已连线的不再接");
ok(!overlaps(full.at), "放在触发右边会压到 Agent 时往下挪开");
const mid = placeClick(g, reg, "wf.confirm", [], { x: 1000, y: 500 });
const size = nodeBox({ id: "x", type: "wf.confirm", x: 0, y: 0 }, reg);
ok(Math.abs(mid.at[0] + size.w / 2 - 1000) <= 1 && Math.abs(mid.at[1] + size.h / 2 - 500) <= 1, "没选: 节点中心在视口中央");
ok(!mid.from, "没选不接线");
const drop = placeDrop(g, reg, "wf.judge", { x: 1200, y: 300 });
ok(drop.at[0] < 1200 && drop.at[0] > 1100 && drop.at[1] < 300 && drop.at[1] > 250, "拖进来: 松手点落在节点头左上");
const onTop = placeDrop(g, reg, "wf.judge", { x: 410, y: 10 });
ok(!overlaps(onTop.at), "松手在已有节点上: 往下挪开");
ok(freshId(g) === "n3" && freshId({ ...g, nodes: [...g.nodes, { id: "n3", type: "wf.post", x: 0, y: 0 }] }) === "n4", "新 id 不重");
console.log(`flow-place: ${n} 项通过`);
