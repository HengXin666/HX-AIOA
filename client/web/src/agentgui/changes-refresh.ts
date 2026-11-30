import type { Turn } from "./reduce";

// 改动页自动刷新 (照 t3code DiffPanel): 一轮结束, 或有改文件的工具做完时, 重新取 git 改动; 连续变化合并成一次
export const CHANGES_REFRESH_MS = 600;
const WRITE_KINDS = new Set(["edit", "delete", "move"]);

/** 变化信号: 已结束的轮数 + 做完的改文件工具数; 值变了就该刷新 */
export function changeSignal(turns: readonly Turn[]): string {
  let done = 0;
  let writes = 0;
  for (const t of turns) {
    if (!t.running) done++;
    for (const it of t.items) if (it.t === "tool" && WRITE_KINDS.has(it.tool.kind) && it.tool.status === "completed") writes++;
  }
  return `${done}:${writes}`;
}
