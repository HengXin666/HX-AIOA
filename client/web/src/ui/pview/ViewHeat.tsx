import type { ViewNode } from "@hx-aioa/protocol";
import { KitHeat } from "../kit";

// 插件界面 1.10 (#1196): 热力格节点 → KitHeat, 只做映射
export function ViewHeat({ n }: { n: Extract<ViewNode, { t: "heat" }> }) {
  return <KitHeat start={n.start} values={n.values} title={n.title} value={n.value} note={n.note} unit={n.unit} tone={n.tone} focus={n.focus} empty={n.empty} />;
}
