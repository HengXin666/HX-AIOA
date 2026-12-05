// node --import tsx client/web/src/agentgui/workflow-edit.check.ts
import { addStep, addTrigger, editable, fileName, newDefText } from "./workflow-edit";

let n = 0;
const ok = (c: unknown, what: string) => {
  n++;
  if (!c) throw new Error(`失败: ${what}`);
};
const j = (s: string | null) => JSON.parse(s ?? "null") as { name: string; triggers: { kind: string }[]; steps: { name: string; kind: string }[] };

const base = newDefText("nightly");
ok(j(base).name === "nightly" && j(base).steps.length === 1 && base.endsWith("}\n"), "新建原文");
ok(editable(base) && !editable("{") && !editable("[]"), "能否用表单改");
const s1 = addStep(base, "command");
ok(j(s1).steps.map((s) => s.name).join() === "test,command", "加一步取 kind 作名字");
const s2 = addStep(s1 ?? "", "command");
ok(j(s2).steps.at(-1)?.name === "command-2", "重名加序号");
ok(j(addStep(base, "ask")).steps.at(-1)?.kind === "ask", "加提问步骤");
ok(addStep("{ 坏", "agent") === null, "原文坏了不改");
ok(j(addStep('{"name":"x"}', "sleep")).steps.length === 1, "没有 steps 时新建");
ok(j(addTrigger(base, "manual")).triggers.length === 1, "手动已有不重复");
ok(j(addTrigger(base, "schedule")).triggers.map((t) => t.kind).join() === "manual,schedule", "加定时");
ok(j(addTrigger(addTrigger(base, "schedule") ?? "", "schedule")).triggers.length === 3, "定时可以有多个");
ok(j(addTrigger('{"name":"x"}', "issues")).triggers.map((t) => t.kind).join() === "manual,issues", "没写 triggers 时按默认手动再加");
ok(fileName(".hxoa/workflows/a.json") === "a.json" && fileName("b.json") === "b.json", "文件名");
console.log(`workflow-edit.check 通过 ${n} 项`);
