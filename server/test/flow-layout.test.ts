import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FLOW_GRAPH_DESK, FLOW_GRAPH_PHONE, checkPluginView, flowChain, flowCycle, flowEdges, flowGraph, flowRail, type ViewFlowItem } from "@hx-aioa/protocol";

// #1104 依赖流的轨道与关系图排法: 样例与安卓 FlowLayoutTest 同一份
type Case = { name: string; items: ViewFlowItem[]; edges: unknown; ended: unknown; rail: unknown; desk: unknown; phone: unknown; chain: Record<string, string[]> };
const FX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/flow/layout.json", import.meta.url), "utf8")) as { cases: Case[]; cycles: { from: string; to: string; cycle: string[] | null }[] };

test("边去掉已结束与冗余的, 轨道与两种关系图按样例排", () => {
  for (const c of FX.cases) {
    const edges = flowEdges(c.items, false);
    assert.deepEqual(edges, c.edges, c.name);
    assert.deepEqual(flowEdges(c.items, true), c.ended, c.name);
    assert.deepEqual(flowRail(c.items, edges), c.rail, c.name);
    assert.deepEqual(flowGraph(c.items, edges, FLOW_GRAPH_DESK), c.desk, c.name);
    assert.deepEqual(flowGraph(c.items, edges, FLOW_GRAPH_PHONE), c.phone, c.name);
    for (const t of c.items) assert.deepEqual([...flowChain(edges, t.id)].sort(), c.chain[t.id], `${c.name} ${t.id}`);
  }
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
