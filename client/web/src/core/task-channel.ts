import type { Envelope, TaskSnapshot } from "@hx-aioa/protocol";

// 任务事件的任务在 data 里 (kind task); 旧帧放在 task 字段
export const taskOf = (ev: Envelope): TaskSnapshot | undefined => (ev.kind === "task" ? ev.data : (ev as { task?: TaskSnapshot }).task);

type Placed = readonly [TaskSnapshot | undefined, string | undefined];
export const placedEv = (ev: Envelope): Placed => {
  const t = taskOf(ev);
  return [t, t?.channel ?? ev.channel];
};
export const placedTask = (t: TaskSnapshot): Placed => [t, t.channel];

// 记下任务所在的会话 (G11: 快照自带 channel, 事件也带); 没变就返回原表, 免得白白重绘
export function noteChannels(map: Record<string, string>, placed: readonly Placed[]): Record<string, string> {
  let next = map;
  for (const [t, channel] of placed) {
    if (!t || !channel || next[t.id] === channel) continue;
    if (next === map) next = { ...map };
    next[t.id] = channel;
  }
  return next;
}
