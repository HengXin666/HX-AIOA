// 任务归群自测 (G11): node --import tsx client/web/src/core/task-channel.check.ts (不进应用包)
import type { Envelope, TaskSnapshot } from "@hx-aioa/protocol";
import { tasksIn } from "../ui/chat/chat-tasks";
import { noteChannels, placedEv, placedTask } from "./task-channel";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const NOW = Date.now();
const task = (id: string, p: Partial<TaskSnapshot> = {}): TaskSnapshot => ({ id, agent: "开发", title: `任务 ${id}`, state: "waiting", created: NOW, updated: NOW, ...p });
const ev = (t: TaskSnapshot, channel?: string) => ({ id: `task:${t.id}`, seq: 0, ts: NOW, kind: "task", priority: "need_me", source: { id: "agent:dev", name: "开发" }, data: t, ...(channel ? { channel } : {}) }) as Envelope;

// 总览快照里的任务不带事件, 只靠快照自带的群
const snap = [task("a", { channel: "g1" }), task("b")];
const fromSnap = noteChannels({}, snap.map(placedTask));
ok(fromSnap.a === "g1" && !("b" in fromSnap), "快照带群的进表, 不带的不进");
const tasks = Object.fromEntries(snap.map((t) => [t.id, t]));
ok(tasksIn({ tasks, taskChannel: fromSnap }, "g1").map((t) => t.id).join() === "a", "群里挂上快照带群的任务");

// 事件: 快照的群优先于事件的群; 只有事件带群时照旧用事件的
ok(noteChannels({}, [placedEv(ev(task("c", { channel: "g2" }), "agent-dev"))]).c === "g2", "快照的群优先");
ok(noteChannels({}, [placedEv(ev(task("d"), "g3"))]).d === "g3", "旧服务端只在事件上带群");
const same = { a: "g1" };
ok(noteChannels(same, [placedTask(task("a", { channel: "g1" }))]) === same, "没变返回原表");

console.log(`task-channel: ${n} 项通过`);
