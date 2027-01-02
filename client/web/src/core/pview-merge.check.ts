// 插件界面结构共享合并 (#2623) 自测: node --import tsx src/core/pview-merge.check.ts (不进应用包)
import type { PluginView, ViewNode } from "@hx-aioa/protocol";
import { pviewMergeAt, type PvPaged } from "./pview-cache";
import { shareView } from "./pview-merge";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const EP3 = "看过 3 话";
const EP4 = "看过 4 话";
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const text = (key: string, t: string): ViewNode => ({ t: "text", key, text: t }) as ViewNode;
const rows = (ids: string[]) => ids.map((id) => ({ id, title: `行 ${id}` }));
const view = (ep: string, ids = ["1", "2", "3"]): PluginView =>
  ({
    v: 1,
    title: "番剧",
    nodes: [text("ep", ep), { t: "section", title: "列表", nodes: [{ t: "list", rows: rows(ids) }] }, { t: "text", text: "没 key 的字" }],
  }) as PluginView;
type Sec = { nodes: { rows: unknown[] }[] };
const listOf = (v: PluginView) => (v.nodes[1] as unknown as Sec).nodes[0]!.rows;

const v1 = view(EP3);
ok(shareView(v1, clone(v1)) === v1, "深相等时返回原界面本身");
ok(shareView(null, v1) === v1 && shareView(undefined, v1) === v1, "手上没有时直接用新的");

const v2 = shareView(v1, view(EP4));
ok(v2 !== v1 && v2.nodes !== v1.nodes, "改了一个叶子: 从根到它的路径是新的");
ok(v2.nodes[0] !== v1.nodes[0] && (v2.nodes[0] as { text: string }).text === EP4, "改了的节点换成新的");
ok(v2.nodes[1] === v1.nodes[1] && v2.nodes[2] === v1.nodes[2], "没变的子树 (含没 key 的节点) 沿用旧引用");
ok(JSON.stringify(v2) === JSON.stringify(view(EP4)), "结果与新界面深相等");

const v3 = shareView(v1, view(EP3, ["0", "1", "2", "3"]));
const [a, b] = [listOf(v1), listOf(v3)];
ok(b[1] === a[0] && b[2] === a[1] && b[3] === a[2], "头部插入: 按 id 对上, 原有的行引用不变");
ok(v3.nodes[0] === v1.nodes[0] && v3.nodes[1] !== v1.nodes[1], "只有插入所在的段是新的");
const v4 = shareView(v1, view(EP3, ["3", "2", "1"]));
ok(listOf(v4)[0] === listOf(v1)[2] && listOf(v4)[2] === listOf(v1)[0], "换序: 各行跟着 id 走");
const keyed = shareView([text("x", "1"), text("y", "2")], [text("z", "0"), text("x", "1"), text("y", "2")]);
ok(keyed.length === 3 && (keyed[0] as { key: string }).key === "z", "节点按 key 对上 (前面插一个)");
const dropped = shareView({ a: 1, b: 2 } as Record<string, number>, { a: 1 });
ok(JSON.stringify(dropped) === '{"a":1}', "少了字段时不留旧字段");

// 按页并帧: 同页结构共享, 切子页时别页缓存直接换上, 没缓存先留旧页
const P1 = "p1";
const P2 = "p2";
const s1: PvPaged = { view: v1, error: null, loading: false, page: P1 };
const same = pviewMergeAt(s1, { view: clone(v1), from: "net", error: null, loading: false }, P1);
ok(same.view === v1, "同页网络帧数据没变: 界面引用不变");
const part = pviewMergeAt(s1, { view: view(EP4), from: "net", error: null, loading: false }, P1);
ok(part.view!.nodes[1] === v1.nodes[1], "同页网络帧: 没变的节点沿用旧引用");
const other = view("子页");
const cached = pviewMergeAt(s1, { view: other, from: "cache", error: null, loading: true }, P2);
ok(cached.view === other && cached.page === P2, "切子页有缓存: 别页的缓存帧直接换上");
const waiting = pviewMergeAt(s1, { view: null, from: "none", error: null, loading: true }, P2);
ok(waiting === s1, "切子页没缓存: 留着旧页等新页");
const arrived = pviewMergeAt(s1, { view: other, from: "net", error: null, loading: false }, P2);
ok(arrived.view === other && arrived.page === P2 && !arrived.loading, "新页到了换上");
const failed = pviewMergeAt(s1, { view: null, from: "none", error: "网络不通", loading: false }, P2);
ok(failed.view === null && failed.error === "网络不通" && failed.page === P2, "新页取不到: 不拿旧页冒充, 报错");

console.log(`pview-merge.check: ${n} 项通过`);
