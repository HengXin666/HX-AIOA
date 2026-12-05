// 网页里编辑工作流定义 (#221): 探针 workflow/source, check, save, delete 的形状; 表单按钮改 JSON 原文 (加步骤, 加触发器)
import type { WfDef, WfProblem, WfStepKind } from "./workflow";

export type WfPreview = WfDef & { plan: { name: string; kind: WfStepKind }[] };
export type WfCheck = { problems: Omit<WfProblem, "file">[]; def?: WfPreview };
export type WfSave = WfCheck & { saved: boolean; file?: string };
export type WfSource = { file: string; text: string };

/** 路由: #/agent/gui/workflows/edit/<文件名> 改, #/agent/gui/workflows/edit 新建 */
export const EDIT_SEG = "edit";
export const CHECK_DEBOUNCE_MS = 400;
const INDENT = 2;

export type AddKind = Exclude<WfStepKind, "wait">;
export const ADD_KINDS: AddKind[] = ["command", "agent", "ask", "sleep"];
const STEP_BASE: Record<AddKind, Record<string, unknown>> = {
  command: { kind: "command", run: "npm test" },
  agent: { kind: "agent", prompt: "说说上一步的结果" },
  ask: { kind: "ask", title: "继续吗?", choices: ["继续", "停下"] },
  sleep: { kind: "sleep", sec: 60 },
};
export type AddTrigger = "manual" | "schedule" | "issues" | "pullRequests";
export const ADD_TRIGGERS: AddTrigger[] = ["manual", "schedule", "issues", "pullRequests"];
const TRIGGER_BASE: Record<AddTrigger, Record<string, unknown>> = {
  manual: { kind: "manual" },
  schedule: { kind: "schedule", at: "09:00" },
  issues: { kind: "issues", labels: [] },
  pullRequests: { kind: "pullRequests", labels: [] },
};

/** 新建时的起始原文 */
export function newDefText(name = "my-workflow"): string {
  return `${JSON.stringify({ name, title: "新工作流", triggers: [{ kind: "manual" }], steps: [{ name: "test", ...STEP_BASE.command }] }, null, INDENT)}\n`;
}

type Obj = Record<string, unknown>;
const parse = (text: string): Obj | null => {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;
  } catch {
    return null;
  }
};
const dump = (o: Obj) => `${JSON.stringify(o, null, INDENT)}\n`;

/** 原文能不能用表单按钮改 (是 JSON 对象) */
export const editable = (text: string): boolean => parse(text) !== null;

/** 末尾加一步, 名字取 kind, 重名加序号; 原文不是 JSON 对象时返回 null */
export function addStep(text: string, kind: AddKind): string | null {
  const o = parse(text);
  if (!o) return null;
  const steps = Array.isArray(o.steps) ? [...(o.steps as unknown[])] : [];
  const names = new Set(steps.map((s) => (s && typeof s === "object" ? String((s as Obj).name ?? "") : "")));
  let name: string = kind;
  for (let i = 2; names.has(name); i++) name = `${kind}-${i}`;
  steps.push({ name, ...STEP_BASE[kind] });
  return dump({ ...o, steps });
}

/** 加一个触发器; 手动 / 新 issue / 新 PR 已有就不重复加 */
export function addTrigger(text: string, kind: AddTrigger): string | null {
  const o = parse(text);
  if (!o) return null;
  const list = Array.isArray(o.triggers) ? [...(o.triggers as unknown[])] : [{ kind: "manual" }];
  const has = list.some((t) => t && typeof t === "object" && (t as Obj).kind === kind);
  if (has && kind !== "schedule") return dump({ ...o, triggers: list });
  return dump({ ...o, triggers: [...list, { ...TRIGGER_BASE[kind] }] });
}

/** 定义文件名 (.hxoa/workflows/x.json -> x.json), 路由里只放它 */
export const fileName = (file: string): string => file.split("/").pop() ?? file;
