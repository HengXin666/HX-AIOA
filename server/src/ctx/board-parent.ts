import { boardLocalId, boardTodoId, type CtxGrant, type TodoInput, type TodoItem } from "@hx-aioa/protocol";

// 看板的父项与前置 (parent / after): Agent 写活 id, 落库换成全行 id, Web 树形与关系图按全行 id 连得上
const NOT_MINE = (id: string) => `父项 ${id} 不在你这组的看板上`;
const SELF = "不能挂到自己下面";

/**
 * 并条之后, 落库之前: parent 只能挂到本派活方已有的或同批写的活上, 不能是自己, 不能成环; after 的活 id 换成全行 id (不在的照旧加前缀, 允许先写后建)。
 * 没带 after 而库里还存着旧的活 id 时顺手换成全行 id, 同一行一起写, 不多写行。只用调用方已读的 rows, 不再扫群。
 */
export function boardLinks(rows: readonly TodoItem[], g: CtxGrant, inputs: TodoInput[]): TodoInput[] | string {
  const own = boardTodoId(g.id, "");
  const localOf = (i: TodoInput) => i.bid ?? i.id.slice(own.length);
  const ids = new Set(rows.map((t) => t.id));
  const mine = new Map<string, string>();
  for (const t of rows) {
    const l = t.leadId === g.id ? boardLocalId(t) : null;
    if (l !== null) mine.set(l, t.id);
  }
  for (const i of inputs) mine.set(localOf(i), i.id);
  const nameOf = new Map([...mine].map(([l, id]) => [id, l]));
  const ref = (x: string) => mine.get(x) ?? (ids.has(x) ? x : boardTodoId(g.id, x));
  const parentOf = new Map(rows.flatMap((t) => (t.parent ? [[t.id, t.parent] as const] : [])));
  const out: TodoInput[] = [];
  for (const i of inputs) {
    const o: TodoInput = { ...i };
    if (typeof i.parent === "string") {
      if (i.parent === localOf(i)) return SELF;
      const p = mine.get(i.parent);
      if (!p) return NOT_MINE(i.parent);
      o.parent = p;
    }
    if (i.parent !== undefined) {
      if (o.parent) parentOf.set(i.id, o.parent);
      else parentOf.delete(i.id);
    }
    if (i.after) o.after = i.after.map(ref);
    else if (i.after === undefined) {
      const old = rows.find((t) => t.id === i.id)?.after;
      // 旧数据存的是活 id: 能对上本组的才换, 对不上的原样留着
      if (old?.some((x) => mine.has(x))) o.after = old.map((x) => mine.get(x) ?? x);
    }
    out.push(o);
  }
  for (const i of out) {
    if (!i.parent) continue;
    const path = [i.id];
    const seen = new Set(path);
    for (let cur = parentOf.get(i.id); cur; cur = parentOf.get(cur)) {
      path.push(cur);
      if (cur === i.id) return `父项成环: ${path.map((x) => nameOf.get(x) ?? x).join(" -> ")}`;
      if (seen.has(cur)) break;
      seen.add(cur);
    }
  }
  return out;
}
