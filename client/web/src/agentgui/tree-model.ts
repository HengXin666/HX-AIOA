import { AG_NODE_FOLDER, AG_NODE_PROJECT, AG_NODE_SESSION, cyclic, isAgBranch, type AgTree, type AgTreePlace } from "@hx-aioa/protocol";

// 左栏文件夹树的纯逻辑 (#126): 会话 + 存下来的结构 -> 嵌套节点; 移动, 改名, 删文件夹都返回新的 AgTree
export type NodeKind = "session" | "project" | "folder";
export type RowLike = { id: string; cwd?: string; updated: number; created?: number; worktree?: { path: string; repo: string } };
/** 会话归哪个项目: worktree 会话归主仓库 (照 t3code, worktree 是同一项目的另一个工作区), 子目录跟着换 */
export const projectCwd = (r: RowLike): string | undefined => {
  const w = r.worktree;
  if (!w || !r.cwd) return r.cwd;
  return r.cwd.startsWith(w.path) ? w.repo + r.cwd.slice(w.path.length) : w.repo;
};
/** 同级没拖过的怎么排 (照 DSH): recent 最近活动在前 (有新动静会跳), stable 按创建时间不跳; 拖过的始终按拖的顺序 */
export type TreeSort = "recent" | "stable";
export type GuiNode<R extends RowLike = RowLike> = {
  id: string;
  kind: NodeKind;
  name: string;
  cwd?: string;
  row?: R;
  parent: string | null;
  pinned: boolean;
  children: GuiNode<R>[];
  // 子树里的会话数与最近活动时间
  count: number;
  latest: number;
  created: number;
};
export type DropPos = "before" | "after" | "inside";

export const sessionNode = (sid: string): string => AG_NODE_SESSION + sid;
export const projectNode = (cwd: string): string => AG_NODE_PROJECT + cwd;
export const kindOf = (id: string): NodeKind => (id.startsWith(AG_NODE_FOLDER) ? "folder" : id.startsWith(AG_NODE_PROJECT) ? "project" : "session");
export const newFolderId = (): string => AG_NODE_FOLDER + Math.random().toString(36).slice(2, 10);
const base = (p: string): string => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

// 同级排序: 文件夹在会话前; 置顶最先; 没排过的 (新来的) 按最近活动在前, 排过的按存下的顺序
function sortKids<R extends RowLike>(list: GuiNode<R>[], at: Record<string, AgTreePlace>, sort: TreeSort): GuiNode<R>[] {
  const rank = (n: GuiNode<R>) => (n.kind === "session" ? 1 : 0);
  return list.sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const oa = at[a.id]?.[1];
    const ob = at[b.id]?.[1];
    if (oa === undefined && ob === undefined) return (sort === "recent" ? b.latest - a.latest : b.created - a.created) || a.name.localeCompare(b.name);
    if (oa === undefined || ob === undefined) return oa === undefined ? -1 : 1;
    return oa - ob;
  });
}

/** rows 里的会话按 tree 挂好; 没挂过的会话进它工作目录的项目, 空项目不显示, 自建文件夹空着也显示;
 *  parentOf: 跨 CLI 编排 (#192) 派出的子会话挂在父会话下面 (只挂一层, 父会话不在 rows 里时照常进项目) */
export function buildTree<R extends RowLike>(rows: readonly R[], tree: AgTree, title: (r: R) => string, sort: TreeSort = "recent", parentOf?: (r: R) => string | undefined): GuiNode<R>[] {
  const nodes = new Map<string, GuiNode<R>>();
  const make = (id: string, kind: NodeKind, name: string, extra: Partial<GuiNode<R>> = {}) =>
    nodes.set(id, { id, kind, name, parent: null, pinned: tree.pins.includes(id), children: [], count: 0, latest: 0, created: 0, ...extra });
  for (const [id, name] of Object.entries(tree.names)) if (id.startsWith(AG_NODE_FOLDER)) make(id, "folder", name);
  const project = (id: string) => {
    if (!nodes.has(id)) make(id, "project", tree.names[id] ?? base(id.slice(AG_NODE_PROJECT.length)), { cwd: id.slice(AG_NODE_PROJECT.length) });
  };
  for (const r of rows) if (projectCwd(r)) project(projectNode(projectCwd(r)!));
  for (const [, [p]] of Object.entries(tree.at)) if (p?.startsWith(AG_NODE_PROJECT)) project(p);
  for (const r of rows) make(sessionNode(r.id), "session", title(r), { row: r, cwd: r.cwd, count: 1, latest: r.updated, created: r.created ?? r.updated });
  const fallback = (n: GuiNode<R>) => (n.kind === "session" && n.row && projectCwd(n.row) ? projectNode(projectCwd(n.row)!) : null);
  for (const n of nodes.values()) {
    const saved = tree.at[n.id]?.[0];
    const want = saved !== undefined && (saved === null || nodes.has(saved)) ? saved : fallback(n);
    n.parent = want !== null && nodes.get(want)?.kind !== "session" ? want : null;
  }
  // 成环的 (另一台设备同时拖出来的) 挂回顶层
  const chain: Record<string, AgTreePlace> = {};
  for (const n of nodes.values()) chain[n.id] = [n.parent, 0];
  for (const n of nodes.values()) if (cyclic(chain, n.id)) ((n.parent = null), (chain[n.id] = [null, 0]));
  if (parentOf)
    for (const n of nodes.values()) {
      const p = n.row ? parentOf(n.row) : undefined;
      const pn = p ? nodes.get(sessionNode(p)) : undefined;
      if (pn && pn !== n && !(pn.row && parentOf(pn.row))) n.parent = pn.id;
    }
  const roots: GuiNode<R>[] = [];
  for (const n of nodes.values()) (n.parent === null ? roots : nodes.get(n.parent)!.children).push(n);
  const finish = (list: GuiNode<R>[]): GuiNode<R>[] => {
    for (const n of list) {
      if (n.kind === "session") {
        // 子会话按派出的先后排在父会话下
        n.children.sort((a, b) => a.created - b.created);
        n.count = 1 + n.children.length;
        n.latest = n.children.reduce((s, c) => Math.max(s, c.latest), n.latest);
        continue;
      }
      n.children = finish(n.children);
      n.count = n.children.reduce((s, c) => s + c.count, 0);
      n.latest = n.children.reduce((s, c) => Math.max(s, c.latest), 0);
      n.created = n.children.reduce((s, c) => Math.max(s, c.created), 0);
    }
    const kept = list.filter((n) => n.kind !== "project" || n.children.length > 0);
    return sortKids(kept, tree.at, sort);
  };
  return finish(roots);
}

/** id -> 节点, 方便按 id 找父与同级 */
export function indexNodes<R extends RowLike>(roots: GuiNode<R>[]): Map<string, GuiNode<R>> {
  const m = new Map<string, GuiNode<R>>();
  const walk = (list: GuiNode<R>[]) => list.forEach((n) => (m.set(n.id, n), walk(n.children)));
  walk(roots);
  return m;
}

/** a 是不是 b 自己或 b 的后代 */
export function within<R extends RowLike>(idx: Map<string, GuiNode<R>>, a: string, b: string): boolean {
  for (let p: string | null = a; p !== null; p = idx.get(p)?.parent ?? null) if (p === b) return true;
  return false;
}

/** 拖到 target 的 pos: 算出新的父节点与排在谁前面; 不能放 (拖进自己, 会话当父) 返回 null */
export function dropTarget<R extends RowLike>(idx: Map<string, GuiNode<R>>, drag: string, target: string | null, pos: DropPos): { parent: string | null; before: string | null } | null {
  if (target === null) return { parent: null, before: null };
  const t = idx.get(target);
  const d = idx.get(drag);
  if (!t || !d || target === drag) return null;
  const branchDrag = d.kind !== "session";
  let parent: string | null;
  let before: string | null = null;
  if (t.kind === "session") {
    parent = t.parent;
    if (!branchDrag) before = pos === "before" ? t.id : nextSibling(idx, t);
  } else if (pos === "inside" || !branchDrag) parent = t.id;
  else {
    parent = t.parent;
    before = pos === "before" ? t.id : nextSibling(idx, t);
  }
  if (branchDrag && parent !== null && within(idx, parent, drag)) return null;
  return { parent, before };
}

function nextSibling<R extends RowLike>(idx: Map<string, GuiNode<R>>, n: GuiNode<R>): string | null {
  const list = siblingsOf(idx, n.parent, n.kind === "session");
  const i = list.indexOf(n.id);
  return list[i + 1] ?? null;
}

/** parent 下同一类 (会话 / 文件夹) 的显示顺序 */
export function siblingsOf<R extends RowLike>(idx: Map<string, GuiNode<R>>, parent: string | null, sessions: boolean): string[] {
  const list = parent === null ? [...idx.values()].filter((n) => n.parent === null) : (idx.get(parent)?.children ?? []);
  return list.filter((n) => (n.kind === "session") === sessions).map((n) => n.id);
}

/** 把 id 挂到 parent 下, 排在 before 前 (null 排最后); 同级整组重编号, 之后两台设备看到同一个顺序 */
export function moveNode<R extends RowLike>(tree: AgTree, idx: Map<string, GuiNode<R>>, id: string, parent: string | null, before: string | null): AgTree {
  if ((parent !== null && !isAgBranch(parent)) || before === id) return tree;
  const list = siblingsOf(idx, parent, kindOf(id) === "session").filter((x) => x !== id);
  const i = before === null ? list.length : Math.max(0, list.indexOf(before));
  list.splice(i, 0, id);
  const at = { ...tree.at };
  list.forEach((x, o) => (at[x] = [parent, o]));
  return { ...tree, at };
}

/** 同级里上移 / 下移一格 (Alt+上下) */
export function nudge<R extends RowLike>(tree: AgTree, idx: Map<string, GuiNode<R>>, id: string, dir: -1 | 1): AgTree {
  const n = idx.get(id);
  if (!n) return tree;
  const list = siblingsOf(idx, n.parent, n.kind === "session");
  const i = list.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return tree;
  [list[i], list[j]] = [list[j]!, list[i]!];
  const at = { ...tree.at };
  list.forEach((x, o) => (at[x] = [n.parent, o]));
  return { ...tree, at };
}

export const renameNode = (tree: AgTree, id: string, name: string): AgTree => ({ ...tree, names: { ...tree.names, [id]: name } });
export const togglePinNode = (tree: AgTree, id: string): AgTree => ({ ...tree, pins: tree.pins.includes(id) ? tree.pins.filter((x) => x !== id) : [...tree.pins, id] });

/** 新建文件夹, 放在 parent 下文件夹的最前 (同级一起编号, 不被新来的项目挤下去) */
export function addFolder<R extends RowLike>(tree: AgTree, idx: Map<string, GuiNode<R>>, parent: string | null, name: string, id = newFolderId()): { tree: AgTree; id: string } {
  const at = { ...tree.at };
  [id, ...siblingsOf(idx, parent, false)].forEach((x, o) => (at[x] = [parent, o]));
  return { id, tree: { ...tree, names: { ...tree.names, [id]: name }, at } };
}

/** 删文件夹: 里面的东西挂到它的父节点, 不丢会话 */
export function removeFolder(tree: AgTree, id: string): AgTree {
  const parent = tree.at[id]?.[0] ?? null;
  const at: Record<string, AgTreePlace> = {};
  for (const [k, p] of Object.entries(tree.at)) if (k !== id) at[k] = p[0] === id ? [parent, p[1]] : p;
  const names = { ...tree.names };
  delete names[id];
  return { names, at, pins: tree.pins.filter((x) => x !== id) };
}

/** 去掉已不存在的会话的位置 (只在拿到完整会话列表时调) */
export function pruneSessions(tree: AgTree, live: ReadonlySet<string>): AgTree {
  const dead = Object.keys(tree.at).filter((k) => k.startsWith(AG_NODE_SESSION) && !live.has(k.slice(AG_NODE_SESSION.length)));
  if (!dead.length) return tree;
  const at = { ...tree.at };
  for (const k of dead) delete at[k];
  return { ...tree, at };
}
