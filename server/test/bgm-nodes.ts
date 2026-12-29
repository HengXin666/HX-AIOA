import type { PluginView, ViewNode } from "@hx-aioa/protocol";

type Of<T extends ViewNode["t"]> = Extract<ViewNode, { t: T }>;

/** 界面里所有节点按出现顺序摊平: section / group 的子节点, tabs 每页的节点都算 (#1069 引导页与主页页签)。 */
export function flatNodes(nodes: ViewNode[]): ViewNode[] {
  return nodes.flatMap((n) => {
    if (n.t === "section" || n.t === "group") return [n, ...flatNodes(n.nodes)];
    if (n.t === "tabs") return [n, ...n.items.flatMap((p) => flatNodes(p.nodes))];
    return [n];
  });
}

export function findNode<T extends ViewNode["t"]>(v: PluginView, t: T, ok: (n: Of<T>) => boolean = () => true): Of<T> | undefined {
  return flatNodes(v.nodes).find((n): n is Of<T> => n.t === t && ok(n as Of<T>));
}

/** 主页 (已连接) 某个页签的节点。 */
export function tabOf(v: PluginView, title: string): ViewNode[] {
  const tabs = v.nodes[0];
  if (tabs?.t !== "tabs") throw new Error("主页第一层应是页签");
  const t = tabs.items.find((x) => x.title === title);
  if (!t) throw new Error(`没有页签 ${title}`);
  return t.nodes;
}

type Posters = Of<"posters">;
const postersIn = (nodes: readonly ViewNode[]) => nodes.filter((n): n is Posters => n.t === "posters");

/** 分组里的海报 (#2351): 在看是一部一行的 rows 横卡, 别的类是海报墙; 继续观看 rail 不算。 */
export function cardsOf(g: ViewNode | null | undefined): Posters["items"] {
  if (!g || g.t !== "group") return [];
  return postersIn(g.nodes).filter((p) => p.layout !== "rail").flatMap((p) => p.items);
}

/** 在看分组顶部的继续观看 rail。 */
export function railOf(g: ViewNode | null | undefined): Posters | undefined {
  return g && g.t === "group" ? postersIn(g.nodes).find((p) => p.layout === "rail") : undefined;
}
