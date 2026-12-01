// 左栏文件夹树自测: node --import tsx client/web/src/agentgui/tree.check.ts (不进应用包)
import { emptyAgTree } from "@hx-aioa/protocol";
import { addFolder, buildTree, dropTarget, indexNodes, moveNode, nudge, pruneSessions, removeFolder, renameNode, type RowLike } from "./tree-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const rows: RowLike[] = [
  { id: "a", cwd: "/w/web", updated: 3 },
  { id: "b", cwd: "/w/web", updated: 5 },
  { id: "c", cwd: "/w/api", updated: 1 },
  { id: "d", updated: 2 },
];
const title = (r: RowLike) => r.id;
const ids = (t = emptyAgTree()) => buildTree(rows, t, title).map((x) => `${x.id}(${x.children.map((c) => c.id).join(",")})`);

ok(ids().join(" ") === "p:/w/web(s:b,s:a) p:/w/api(s:c) s:d()", `缺省按项目成组, 新的在前: ${ids().join(" ")}`);
let idx = indexNodes(buildTree(rows, emptyAgTree(), title));
let { tree, id: f } = addFolder(emptyAgTree(), idx, null, "常用");
idx = indexNodes(buildTree(rows, tree, title));
ok(buildTree(rows, tree, title)[0]!.id === f, "新文件夹在最前");
const into = dropTarget(idx, "s:a", f, "inside")!;
tree = moveNode(tree, idx, "s:a", into.parent, into.before);
idx = indexNodes(buildTree(rows, tree, title));
ok(idx.get("s:a")!.parent === f && idx.get(f)!.count === 1, "会话拖进文件夹");
ok(dropTarget(idx, f, "s:d", "before")?.parent === null, "文件夹拖到会话上 = 放进会话所在的那层");
ok(dropTarget(idx, f, f, "inside") === null, "不能拖进自己");
const sub = addFolder(tree, idx, f, "子");
tree = sub.tree;
idx = indexNodes(buildTree(rows, tree, title));
ok(idx.get(sub.id)!.parent === f, "子文件夹挂在父下");
ok(dropTarget(idx, f, sub.id, "inside") === null, "不能拖进自己的后代");
const t2 = dropTarget(idx, "s:c", "s:b", "before")!;
tree = moveNode(tree, idx, "s:c", t2.parent, t2.before);
idx = indexNodes(buildTree(rows, tree, title));
ok(idx.get("p:/w/web")!.children.map((x) => x.id).join() === "s:c,s:b", "拖到会话前: 跨项目排序");
ok(!idx.has("p:/w/api"), "空项目不显示");
tree = nudge(tree, idx, "s:c", 1);
idx = indexNodes(buildTree(rows, tree, title));
ok(idx.get("p:/w/web")!.children.map((x) => x.id).join() === "s:b,s:c", "Alt+下 下移一格");
ok(moveNode(tree, idx, "s:b", "p:/w/web", "s:b") === tree, "排到自己前面不变");
tree = renameNode(tree, "p:/w/web", "网页");
ok(buildTree(rows, tree, title).some((x) => x.name === "网页"), "项目别名");
tree = removeFolder(tree, f);
idx = indexNodes(buildTree(rows, tree, title));
ok(!idx.has(f) && idx.get(sub.id)!.parent === null && idx.get("s:a")!.parent === null, "删文件夹: 里面的挂到上一层");
const pruned = pruneSessions(tree, new Set(["b", "c", "d"]));
ok(!("s:a" in pruned.at) && "s:b" in pruned.at, "去掉已删会话的位置");
const loop = { names: { "f:x": "x", "f:y": "y" }, at: { "f:x": ["f:y", 0], "f:y": ["f:x", 0] } as Record<string, [string | null, number]>, pins: [] };
ok(indexNodes(buildTree([], loop, title)).size === 2 && buildTree([], loop, title).length === 1, "成环的断开一处挂回顶层");
// worktree 会话归主仓库的项目, 子目录跟着换
const wt: RowLike[] = [{ id: "w", cwd: "/h/worktrees/web-1/aioa-x/pkg", updated: 9, worktree: { path: "/h/worktrees/web-1/aioa-x", repo: "/w/web" } }];
const wIds = buildTree(wt, emptyAgTree(), title).map((x) => x.id);
ok(wIds.join(" ") === "p:/w/web/pkg", `worktree 会话进主仓库项目: ${wIds.join(" ")}`);
console.log(`文件夹树自测 ${n} 项通过`);
