import type { TaskSnapshot, TaskState } from "@hx-aioa/protocol";
import { expiredOf } from "../agent/task-opts";

// 群聊里的 Agent 任务 (#416 P0-5, 对照安卓 chat/TaskWork.kt tasksIn 与 GroupAgents.kt railOf): 纯逻辑, 自测 chat-tasks.check.ts

const ACTIVE: ReadonlySet<TaskState> = new Set(["running", "waiting"]);
// 工作轨最多排几个任务, 其余写 "等 n 个"
export const RAIL_MAX = 3;

type Feedish = { tasks: Record<string, TaskSnapshot>; taskChannel: Record<string, string> };

// 归到这个会话的进行中任务 (任务事件带 channel 的; 等待已超时的不算), 等你确认的在前, 同类新的在前
export function tasksIn(snap: Feedish, channel: string, now = Date.now()): TaskSnapshot[] {
  return Object.values(snap.tasks)
    .filter((t) => ACTIVE.has(t.state) && snap.taskChannel[t.id] === channel && !(t.state === "waiting" && expiredOf(t, now)))
    .sort((a, b) => (a.state === "waiting" ? 0 : 1) - (b.state === "waiting" ? 0 : 1) || b.updated - a.updated);
}

// 输入框上方的审批卡: 等你确认且没超时的
export const waitingOf = (tasks: readonly TaskSnapshot[], now = Date.now()): TaskSnapshot[] => tasks.filter((t) => t.state === "waiting" && !expiredOf(t, now));

export type RailItem = { id: string; agent: string; text: string; waiting: boolean; progress?: number };
export type Rail = { items: RailItem[]; more: number };

// 页头工作轨: 每个任务一段 "谁 · 在做什么", 运行中的在前并带进度 (等你确认的卡已在输入框上方); 没有任务不画
export function railOf(tasks: readonly TaskSnapshot[], harness: string): Rail | null {
  if (!tasks.length) return null;
  const ordered = [...tasks.filter((t) => t.state === "running"), ...tasks.filter((t) => t.state !== "running")];
  const items = ordered.slice(0, RAIL_MAX).map((t) => ({
    id: t.id,
    agent: t.agent || harness,
    text: t.state === "waiting" ? `等你确认: ${t.title}` : t.step || t.title,
    waiting: t.state === "waiting",
    ...(t.state === "running" && typeof t.progress === "number" ? { progress: Math.round(Math.min(1, Math.max(0, t.progress)) * 100) } : {}),
  }));
  return { items, more: tasks.length - items.length };
}
