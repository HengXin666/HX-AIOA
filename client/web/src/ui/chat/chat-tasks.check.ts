// 群聊 Agent 任务自测 (#416 P0-5), 对照安卓 TaskWork.kt tasksIn / approval 与 GroupAgents.kt railOf: node --import tsx client/web/src/ui/chat/chat-tasks.check.ts (不进应用包)
import type { TaskSnapshot } from "@hx-aioa/protocol";
import { actOf, choicesOf, expiredOf } from "../agent/task-opts";
import { RAIL_MAX, railOf, tasksIn, waitingOf } from "./chat-tasks";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const NOW = 1_000_000_000;
const task = (id: string, p: Partial<TaskSnapshot> = {}): TaskSnapshot => ({ id, agent: "构建机器人", title: `任务 ${id}`, state: "waiting", created: NOW - 60_000, updated: NOW, ...p });

// 归属: 只要本群的, 只要进行中的, 等你确认在前, 同类新的在前
const tasks = {
  a: task("a", { state: "running", updated: NOW + 5 }),
  b: task("b", { updated: NOW + 1 }),
  c: task("c", { updated: NOW + 3 }),
  d: task("d", { state: "done" }),
  e: task("e"),
  f: task("f"),
};
const taskChannel = { a: "g1", b: "g1", c: "g1", d: "g1", e: "g2" };
const inG1 = tasksIn({ tasks, taskChannel }, "g1").map((t) => t.id);
ok(inG1.join() === "c,b,a", `本群任务排序 ${inG1.join()}`);
ok(tasksIn({ tasks, taskChannel }, "g3").length === 0, "别的群没有");
ok(!tasksIn({ tasks, taskChannel }, "g1").some((t) => t.id === "f"), "没有会话的任务不进群");
const late = { ...tasks, h: task("h", { prompt: { id: "p", question: "q", options: [], expired: true } }) };
ok(!tasksIn({ tasks: late, taskChannel: { ...taskChannel, h: "g1" } }, "g1").some((t) => t.id === "h"), "等待已超时的不进群");

// 超时的不再挂卡
const expired = task("x", { prompt: { id: "p", question: "q", options: [], expires: NOW - 1 } });
ok(expiredOf(expired, NOW), "过了 expires 算超时");
ok(waitingOf([expired, task("y"), task("z", { state: "running" })], NOW).map((t) => t.id).join() === "y", "只留没超时的等待");

// 键: 默认选项 → 批准一次 / 拒绝, 没有更多
const plain = choicesOf(task("p"));
ok(plain.once?.id === "approve" && plain.onceLabel === "批准一次", "默认主键是 批准一次");
ok(plain.deny.id === "reject" && plain.more.length === 0, "默认有拒绝, 没有更多");

// 键: Agent 自定义的范围; primary 是主键, 其余进更多; 没给拒绝也补上
const custom = choicesOf(
  task("q", {
    prompt: {
      id: "p",
      question: "rm -rf dist",
      options: [
        { id: "session", label: "本会话都允许" },
        { id: "once", label: "只这一次", style: "primary" },
        { id: "always", label: "一直允许", style: "danger" },
      ],
    },
  }),
);
ok(custom.once?.id === "once" && custom.onceLabel === "只这一次", "primary 当主键, 用它自己的名字");
ok(custom.deny.id === "reject", "没给拒绝时补默认拒绝");
ok(custom.more.map((o) => o.id).join() === "session,always", "其余进更多");
const noPrimary = choicesOf(task("r", { prompt: { id: "p", question: "q", options: [{ id: "reject", label: "不要" }, { id: "go", label: "执行" }] } }));
ok(noPrimary.once?.id === "go" && noPrimary.deny.label === "不要" && noPrimary.more.length === 0, "没有 primary 时第一个非拒绝的当主键, 拒绝用 Agent 的名字");

// 提交: 默认 id 直接是动作, 自定义的走 approve + option
ok(actOf({ id: "approve", label: "批准" }).kind === "approve" && actOf({ id: "approve", label: "" }).option === undefined, "approve 原样");
ok(actOf({ id: "reject", label: "拒绝" }).kind === "reject", "reject 原样");
const a = actOf({ id: "session", label: "本会话都允许" });
ok(a.kind === "approve" && a.option === "session", "自定义选项 = approve + option");

// 工作轨: 等待写 "等你确认", 运行中写当前步与进度, 超出写等 n 个
ok(railOf([], "HX") === null, "没有任务不画");
const rail = railOf([task("w", { title: "删除构建产物" }), task("run", { state: "running", step: "跑测试 3/5", progress: 0.6, agent: "" })], "HX")!;
ok(rail.items[0]!.agent === "HX" && rail.items[0]!.text === "跑测试 3/5" && rail.items[0]!.progress === 60, "运行中的排前面, 没名字用 HARNESS");
ok(rail.items[1]!.text === "等你确认: 删除构建产物" && rail.items[1]!.waiting && rail.items[1]!.progress === undefined, "等待的一段");
const many = railOf(Array.from({ length: RAIL_MAX + 2 }, (_, i) => task(`m${i}`, { state: "running", progress: 2 })), "HX")!;
ok(many.items.length === RAIL_MAX && many.more === 2 && many.items[0]!.progress === 100, "最多排 RAIL_MAX 个, 进度夹到 100");

console.log(`chat-tasks: ${n} 项通过`);
