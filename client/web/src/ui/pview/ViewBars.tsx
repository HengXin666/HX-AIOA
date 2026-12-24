import type { ViewNode } from "@hx-aioa/protocol";
import { KitBars } from "../kit";

// 插件界面 1.9 (#1259): 柱状图节点 → KitBars, 只做映射
export function ViewBars({ n }: { n: Extract<ViewNode, { t: "bars" }> }) {
  return <KitBars labels={n.labels} series={n.series} line={n.line} title={n.title} value={n.value} note={n.note} avg={n.avg} focus={n.focus} empty={n.empty} />;
}
