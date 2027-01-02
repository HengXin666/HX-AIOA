import { MAX_TODO_AFTER, type TodoItem, type TodoState } from "./plugin";

// 先后依赖与「接下来」(#1100): 两端同一语义, 安卓照 protocol/fixtures/todo/next.json 移植
// verify (#2422): 待验收, 负责人已停下等验收, 不进接下来, 它的后续仍等它
export type TodoFlowStatus = "next" | "blocked" | "hold" | "verify" | "done";
// waiting: 卡住它的前置 id (按 after 的顺序); unlocks: 还在等它的后续 id (按输入顺序), 它结束了就空
export type TodoFlow = { status: TodoFlowStatus; waiting: string[]; unlocks: string[] };
type FlowItem = { id: string; state: TodoState; after?: readonly string[] };

const ENDED: readonly TodoState[] = ["done", "dropped"];
export const todoEnded = (s: TodoState): boolean => ENDED.includes(s);

/** 每条待办的流转状态; 指向不存在或已结束的前置视为已满足。 */
export function todoFlow<T extends FlowItem>(items: readonly T[]): Map<string, TodoFlow> {
  const byId = new Map(items.map((t) => [t.id, t]));
  const out = new Map<string, TodoFlow>(items.map((t) => [t.id, { status: "done", waiting: [], unlocks: [] }]));
  for (const t of items) {
    const f = out.get(t.id)!;
    if (todoEnded(t.state)) continue;
    for (const a of new Set(t.after ?? [])) {
      const pre = byId.get(a);
      if (a === t.id || !pre || todoEnded(pre.state)) continue;
      f.waiting.push(a);
      out.get(a)!.unlocks.push(t.id);
    }
    f.status = t.state === "needs_verify" ? "verify" : t.state === "hold" ? "hold" : f.waiting.length ? "blocked" : "next";
  }
  return out;
}

/** 「接下来」: 只留 status=next 的, doing 在前, 再按星标, 截止近, prio, 解锁多, 创建早, id 排。 */
export function nextOrder<T extends TodoItem>(items: readonly T[], flow: Map<string, TodoFlow>): T[] {
  const unlocks = (t: T) => flow.get(t.id)?.unlocks.length ?? 0;
  const keys = (t: T): number[] => [t.state === "doing" ? 0 : 1, t.star ? 0 : 1, t.due ?? Number.MAX_SAFE_INTEGER, t.prio, -unlocks(t), t.created];
  return items
    .filter((t) => flow.get(t.id)?.status === "next")
    .map((t) => ({ t, k: keys(t) }))
    .sort((a, b) => cmpKeys(a.k, b.k) || (a.t.id < b.t.id ? -1 : a.t.id > b.t.id ? 1 : 0))
    .map((x) => x.t);
}

function cmpKeys(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}

/** 写 id 的前置为 after 前的整群校验: 自己, 超量, 成环; 通过返回 null。 */
export function afterError(items: readonly { id: string; after?: readonly string[] }[], id: string, after: readonly string[]): string | null {
  if (after.includes(id)) return "after 不能含自己";
  if (new Set(after).size > MAX_TODO_AFTER) return `after 最多 ${MAX_TODO_AFTER} 个前置`;
  const edges = new Map(items.map((t) => [t.id, t.after ?? []]));
  edges.set(id, after);
  const seen = new Set<string>();
  const path: string[] = [id];
  const dfs = (cur: string): boolean => {
    for (const nx of edges.get(cur) ?? []) {
      if (nx === id) return true;
      if (seen.has(nx)) continue;
      seen.add(nx);
      path.push(nx);
      if (dfs(nx)) return true;
      path.pop();
    }
    return false;
  };
  return dfs(id) ? `前置成环: ${[...path, id].join(" -> ")}` : null;
}
