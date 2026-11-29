import type { Todo } from "../../core/todos";

// 待办父子树 (对照安卓 todo/TodoTree.kt, #152): 建树, 子孙进度, 被筛掉父项的孤儿; 看板各列与列表各分组共用

/**
 * 树的一个节点。kids 是同一视图里显示的子项; done / total 是全部子孙里完成了几条 (不受筛选影响);
 * above 不为空时这是孤儿: 父项存在但不在这一列 / 这次筛选里, 行上标出上级。
 */
export type TodoNode = { t: Todo; kids: TodoNode[]; done: number; total: number; above?: Todo };

export const finished = (t: Todo) => t.state === "done" || t.state === "dropped";
// 看全部群时不同群的待办 id 可能相同, 一律带群区分
export const uid = (t: Pick<Todo, "channel" | "id">) => `${t.channel}:${t.id}`;

// 未完成在前, 星标在前, 截止近的在前, 再按优先级和新旧
export const todoOrder = (a: Todo, b: Todo) =>
  Number(finished(a)) - Number(finished(b)) ||
  Number(Boolean(b.star)) - Number(Boolean(a.star)) ||
  (a.due ?? Infinity) - (b.due ?? Infinity) ||
  a.prio - b.prio ||
  b.created - a.created;

/** 全部待办的父子索引: parent 字段优先 (同群), 其次 GitHub 的父 issue。 */
export class TodoIndex {
  private readonly byId = new Map<string, Todo>();
  private readonly byIssue = new Map<string, Todo>();
  private readonly kids = new Map<string, Todo[]>();
  private readonly memo = new Map<string, [number, number]>();

  constructor(rows: Todo[]) {
    for (const t of rows) {
      this.byId.set(uid(t), t);
      if (t.repo && t.issue) this.byIssue.set(`${t.repo}#${t.issue}`, t);
    }
    for (const t of this.byId.values()) {
      const p = this.parentOf(t);
      if (p) this.kids.set(uid(p), [...(this.kids.get(uid(p)) ?? []), t]);
    }
  }

  parentOf(t: Todo): Todo | undefined {
    const p = (t.parent ? this.byId.get(`${t.channel}:${t.parent}`) : undefined) ?? (t.gh?.parent && t.repo ? this.byIssue.get(`${t.repo}#${t.gh.parent}`) : undefined);
    return p && uid(p) !== uid(t) ? p : undefined;
  }

  /** 全部子孙的 [完成数, 总数]; 成环的只算一遍。 */
  progress(t: Todo): [number, number] {
    const hit = this.memo.get(uid(t));
    if (hit) return hit;
    const out = this.walk(t, new Set());
    this.memo.set(uid(t), out);
    return out;
  }

  private walk(t: Todo, seen: Set<string>): [number, number] {
    seen.add(uid(t));
    let done = 0;
    let total = 0;
    for (const k of this.kids.get(uid(t)) ?? []) {
      if (seen.has(uid(k))) continue;
      const [d, n] = this.walk(k, seen);
      done += d + Number(finished(k));
      total += n + 1;
    }
    return [done, total];
  }
}

/**
 * 显示用的森林: rows 是要显示的 (筛选后 / 某一列), all 是全部待办 (算进度, 认孤儿)。
 * 父项不在 rows 里的升为根并记下上级; 成环的补成根, 一条都不丢。
 */
export function forest(rows: Todo[], all: Todo[] = rows, index = new TodoIndex(all)): TodoNode[] {
  const shown = new Set(rows.map(uid));
  const kids = new Map<string, Todo[]>();
  const roots: [Todo, Todo | undefined][] = [];
  for (const t of rows) {
    const p = index.parentOf(t);
    if (p && shown.has(uid(p))) kids.set(uid(p), [...(kids.get(uid(p)) ?? []), t]);
    else roots.push([t, p]);
  }
  const seen = new Set<string>();
  const node = (t: Todo, above?: Todo): TodoNode => {
    seen.add(uid(t));
    const sub = (kids.get(uid(t)) ?? []).filter((k) => !seen.has(uid(k))).sort(todoOrder).map((k) => node(k));
    const [done, total] = index.progress(t);
    return { t, kids: sub, done, total, ...(above ? { above } : {}) };
  };
  const out = roots.sort((a, b) => todoOrder(a[0], b[0])).map(([t, p]) => node(t, p));
  for (const t of [...rows].sort(todoOrder)) if (!seen.has(uid(t))) out.push(node(t));
  return out;
}

/** 节点与显示出来的子孙一共几行。 */
export const sizeOf = (n: TodoNode): number => 1 + n.kids.reduce((s, k) => s + sizeOf(k), 0);

const FOCUS_SOON_MS = 24 * 3_600_000;

/** 重点待办 (总览): 星标, 急, 24 小时内到期与已逾期; 平铺, 带进度与上级。 */
export function focusNodes(all: Todo[], now = Date.now()): TodoNode[] {
  const index = new TodoIndex(all);
  return all
    .filter((t) => !finished(t) && (t.star || t.prio === 1 || (t.due !== undefined && t.due - now < FOCUS_SOON_MS)))
    .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || Number(Boolean(b.star)) - Number(Boolean(a.star)) || a.prio - b.prio)
    .map((t) => {
      const [done, total] = index.progress(t);
      const above = index.parentOf(t);
      return { t, kids: [], done, total, ...(above ? { above } : {}) };
    });
}
