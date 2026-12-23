import type { TodoState } from "@hx-aioa/protocol";
import type { Todo } from "../../core/todos";
import { flowOf, nextView } from "./model";

// 「接下来」视图的分段 (#1100): 前置只认同群, 两个群里同 id 的待办互不影响; 勾掉前置后后续当场进 接下来
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
let n = 0;
const todo = (channel: string, id: string, state: TodoState, after?: string[]): Todo => ({ channel, id, title: id, state, prio: 2, created: ++n, updated: n, ...(after ? { after } : {}) });

const rows = [todo("g1", "a", "open"), todo("g1", "b", "open", ["a"]), todo("g1", "c", "hold"), todo("g1", "d", "done"), todo("g2", "a", "done"), todo("g2", "b", "doing", ["a"])];
const f = flowOf(rows);
same(f.get("g1:b")?.waiting, ["g1:a"], "g1 的 b 等 g1 的 a");
same(f.get("g1:a")?.unlocks, ["g1:b"], "g1 的 a 解锁 g1 的 b");
same(f.get("g2:b")?.status, "next", "g2 的 a 已完成, g2 的 b 不受 g1 的 a 影响");

const v = nextView(rows);
same(v.next.map((t) => `${t.channel}:${t.id}`), ["g2:b", "g1:a"], "进行中在前, 只留现在能做的");
same(v.blocked.map((t) => `${t.channel}:${t.id}`), ["g1:b"], "在等前置的折起");
same(v.hold.map((t) => `${t.channel}:${t.id}`), ["g1:c"], "挂起的单独一段");
same(v.done.length, 2, "已完成的单独一段");

const after = nextView(rows.map((t) => (t.channel === "g1" && t.id === "a" ? { ...t, state: "done" as const } : t)));
same(after.next.map((t) => `${t.channel}:${t.id}`), ["g2:b", "g1:b"], "勾掉 a 后 b 当场进 接下来");
console.log("next-model.check: 通过");
