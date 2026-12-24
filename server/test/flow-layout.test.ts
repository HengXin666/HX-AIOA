import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FLOW_GRAPH_DESK, FLOW_GRAPH_PHONE, checkPluginView, flowChain, flowCycle, flowEdges, flowGraph, flowLit, flowPhoneWidth, flowRail, flowWidest, type DepGraph, type ViewFlowItem } from "@hx-aioa/protocol";

// #1104 依赖流的轨道与关系图排法: 样例与安卓 FlowLayoutTest 同一份
type Case = { name: string; items: ViewFlowItem[]; edges: unknown; ended: unknown; rail: unknown; desk: DepGraph; phone: DepGraph; chain: Record<string, string[]>; lit: Record<string, string[]>; widest: number };
const FX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/flow/layout.json", import.meta.url), "utf8")) as { cases: Case[]; cycles: { from: string; to: string; cycle: string[] | null }[]; phoneWidth: { screen: number; n: number; w: number }[] };

test("边去掉已结束与冗余的, 轨道与两种关系图按样例排", () => {
  for (const c of FX.cases) {
    const edges = flowEdges(c.items, false);
    assert.deepEqual(edges, c.edges, c.name);
    assert.deepEqual(flowEdges(c.items, true), c.ended, c.name);
    assert.deepEqual(flowRail(c.items, edges), c.rail, c.name);
    assert.deepEqual(flowGraph(c.items, edges, FLOW_GRAPH_DESK), c.desk, c.name);
    assert.deepEqual(flowGraph(c.items, edges, FLOW_GRAPH_PHONE), c.phone, c.name);
    for (const t of c.items) assert.deepEqual([...flowChain(edges, t.id)].sort(), c.chain[t.id], `${c.name} ${t.id}`);
    for (const t of c.items) assert.deepEqual([...flowLit(edges, t.id)].sort(), c.lit[t.id], `${c.name} lit ${t.id}`);
    assert.equal(flowWidest(c.items, edges), c.widest, c.name);
  }
  for (const p of FX.phoneWidth) assert.equal(flowPhoneWidth(p.screen, p.n), p.w);
});

// 线上的点 (三次曲线按 Web 与安卓同一种画法, 控制点在两点中线上) 不进别的节点的框
function crossesNode(g: DepGraph, dir: "h" | "v"): string[] {
  const bad: string[] = [];
  for (const e of g.edges) {
    for (let i = 1; i < e.pts.length; i++) {
      const [ax, ay] = e.pts[i - 1]!;
      const [bx, by] = e.pts[i]!;
      for (let k = 1; k < 20; k++) {
        const t = k / 20;
        const u = 1 - t;
        const bez = (a: number, b: number, c1: number, c2: number) => u * u * u * a + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * b;
        const m = dir === "h" ? (ax + bx) / 2 : (ay + by) / 2;
        const x = dir === "h" ? bez(ax, bx, m, m) : bez(ax, bx, ax, bx);
        const y = dir === "h" ? bez(ay, by, ay, by) : bez(ay, by, m, m);
        for (const n of g.nodes) if (n.id !== e.from && n.id !== e.to && x > n.x + 1 && x < n.x + n.w - 1 && y > n.y + 1 && y < n.y + n.h - 1) bad.push(`${e.from}>${e.to} 穿过 ${n.id}`);
      }
    }
  }
  return bad;
}

test("连线不穿过别的节点, 两种方向都是", () => {
  for (const c of FX.cases) {
    const edges = flowEdges(c.items, true);
    assert.deepEqual(crossesNode(flowGraph(c.items, edges, FLOW_GRAPH_DESK), "h"), [], c.name);
    assert.deepEqual(crossesNode(flowGraph(c.items, edges, FLOW_GRAPH_PHONE), "v"), [], c.name);
  }
});

test("网站改版: 写接口经占位点直连联调, 联调直连上线, 联调两条入线分开端口", () => {
  const site = FX.cases[0]!;
  const g = flowGraph(site.items, flowEdges(site.items, false), FLOW_GRAPH_DESK);
  const api = g.edges.find((e) => e.from === "api" && e.to === "join")!;
  assert.ok(api.pts.every((p) => p[1] === api.pts[0]![1]), "写接口 → 联调 是一条水平直线");
  const live = g.edges.find((e) => e.from === "join" && e.to === "live")!;
  assert.equal(live.pts[0]![1], live.pts.at(-1)![1]);
  const ins = g.edges.filter((e) => e.to === "join").map((e) => e.pts.at(-1)![1]);
  assert.equal(new Set(ins).size, 2);
});

test("冗余依赖不画: 上线等联调与出设计稿, 出设计稿已经经联调到上线", () => {
  const site = FX.cases[0]!;
  assert.ok(!flowEdges(site.items, false).some((e) => e.from === "design" && e.to === "live"));
});

test("连线成环时给出环上的事项, 不成环给 null", () => {
  const all = FX.cases.flatMap((c) => c.items);
  for (const c of FX.cycles) assert.deepEqual(flowCycle(all, c.from, c.to), c.cycle, `${c.from} -> ${c.to}`);
});

test("flow 节点校验: 状态, 重复 id, 前置个数", () => {
  const ok = { v: 1, nodes: [{ t: "flow", graph: true, items: [{ id: "a", title: "A", state: "next" }, { id: "b", title: "B", state: "wait", after: ["a"] }], link: { call: "link", label: "连线" } }] };
  assert.deepEqual(checkPluginView(ok), []);
  const bad = { v: 1, nodes: [{ t: "flow", show: "map", items: [{ id: "a", title: "A", state: "doing" }, { id: "a", title: "A", state: "next", after: Array(21).fill("x") }] }] };
  assert.equal(checkPluginView(bad).length, 3);
});
