// 切点 workspace.progress.digest 的 core 自测 (#861): node --import tsx protocol/src/v1/progress-digest.check.ts
import { ckptHuman, laneDigest, opText } from "./progress-digest";
import type { HxoaAgentActivity } from "./plugin-hxoa-activity";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const T = "2026-12-20T12:00:00Z";
const lane = (p: Partial<HxoaAgentActivity>): HxoaAgentActivity => ({ id: "t:a", ws: "w", home: false, tok: "t", label: "codex", agent: "", state: "working", ops: 0, writes: 0, files: [], repos: [], started: T, last: T, recent: [], spark: [], ckpts: 0, fails: 0, attention: [], ...p });

ok(ckptHuman("step", "start") === null && ckptHuman("step", "done") === null && ckptHuman("input", "aioa #12: 做吧") !== null, "只有状态词的 step 检查点不显示, 有说明的显示");
ok(ckptHuman("step", "读出 hxoad 字段")?.label === "进展" && ckptHuman("verify", "pnpm test 通过")?.label === "验证", "阶段写中文");
ok(opText({ at: T, op: "exec", target: "pnpm build", ok: false, dur: 2000 })?.text === "跑了 pnpm build" && opText({ at: T, op: "exec", target: "x", ok: false, dur: 2000 })?.note === "失败 · 2 秒", "命令写跑了什么与结果");
ok(opText({ at: T, op: "write", act: "patch", target: "client/web/src/ui/chat/ProgressCard.tsx" })?.text === "改了 chat/ProgressCard.tsx", "写文件只留最后两段路径");
ok(opText({ at: T, op: "ckpt", act: "step", target: "start" }) === null, "计划项开工的检查点不算动作");

const plan = lane({
  steps: [
    { id: "a1", title: "读出 hxoad 字段", note: "活动解析补上 steps", state: "done", src: "plan" },
    { id: "a2", title: "进度卡写成人话", state: "current", src: "plan" },
    { id: "a3", title: "侧栏展开运行中 Agent", state: "pending", src: "plan" },
  ],
  recent: [
    { id: 3, at: T, op: "ckpt", act: "step", target: "start" },
    { id: 2, at: T, op: "exec", target: "pnpm -C client/web build", ok: true, dur: 38000 },
  ],
});
const d = laneDigest(plan);
ok(d.step?.title === "进度卡写成人话" && d.step.done === 1 && d.step.total === 3, "计划写正在做的计划项与第几项");
ok(d.prev?.title === "读出 hxoad 字段" && d.prev.note === "活动解析补上 steps", "上一步写做完的计划项与 done 说明");
ok(d.act?.text === "跑了 pnpm -C client/web build" && d.act.note === "通过 · 38 秒", "最近动作跳过记账检查点");
ok(laneDigest(lane({ ...plan, current: { op: "exec", target: "pnpm test", since: T } })).act?.text === "正在跑 pnpm test", "在跑的命令优先");
const done = laneDigest(lane({ steps: [{ title: "a 项", state: "done", src: "plan", note: "做完了 a" }, { title: "b 项", state: "done", src: "plan", note: "done" }] }));
ok(done.step?.done === 2 && done.step.title === undefined && done.prev?.title === "b 项" && done.prev.note === undefined, "全部做完不写正在做, 上一步是最后一项, 只有状态词的说明不写");
ok(laneDigest(lane({ plan: { steps: ["老计划一", "老计划二"], done: 1, at: T } })).step?.title === "老计划二", "老 hxoad 退回 plan 标题表");
console.log(`progress-digest.check: ${n} 项通过`);
