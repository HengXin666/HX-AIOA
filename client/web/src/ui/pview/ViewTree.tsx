import type { ViewTreeNode } from "@hx-aioa/protocol";
import { KitTree, type KitTreeGroup } from "../kit";
import { cellsOf } from "./nodes";
import { ViewList } from "./ViewList";

const groupOf = (g: ViewTreeNode): KitTreeGroup => ({
  id: g.id,
  title: g.title,
  ...(g.summary ? { summary: cellsOf(g.summary) } : {}),
  ...(g.badges ? { badges: g.badges } : {}),
  ...(g.open !== undefined ? { open: g.open } : {}),
  ...(g.children ? { children: g.children.map(groupOf) } : {}),
  ...(g.rows?.length ? { rows: <ViewList rows={g.rows} inset={false} /> } : {}),
});

/** 分组树 (KitTree): 组头也是一行, 汇总在次行; 展开状态只记在本页。 */
export function ViewTree({ nodes, empty }: { nodes: ViewTreeNode[]; empty?: string }) {
  return <KitTree groups={nodes.map(groupOf)} empty={empty} />;
}
