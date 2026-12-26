import type { AgentBoardGroup } from "@hx-aioa/protocol";

// Agent 状态列表哪些分段收起 (#1503): 目前只有空闲能收; 存本机, 刷新后照旧; 侧栏弹层与 Agent 看板整页共用, 一处改另一处跟着变
export const FOLDABLE: ReadonlySet<AgentBoardGroup> = new Set<AgentBoardGroup>(["idle"]);
const KEY = "aioa.agentBoard.folded";
const subs = new Set<() => void>();

function read(): ReadonlySet<AgentBoardGroup> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((g): g is AgentBoardGroup => FOLDABLE.has(g as AgentBoardGroup)) : []);
  } catch {
    return new Set();
  }
}

let folded = read();

export const agentBoardFold = {
  get: (): ReadonlySet<AgentBoardGroup> => folded,
  on(fn: () => void): () => void {
    subs.add(fn);
    return () => void subs.delete(fn);
  },
  toggle(g: AgentBoardGroup): void {
    if (!FOLDABLE.has(g)) return;
    const n = new Set(folded);
    if (!n.delete(g)) n.add(g);
    folded = n;
    try {
      localStorage.setItem(KEY, JSON.stringify([...n]));
    } catch {
      // 存不了 (隐私模式) 就只在本页记着
    }
    for (const fn of subs) fn();
  },
};
