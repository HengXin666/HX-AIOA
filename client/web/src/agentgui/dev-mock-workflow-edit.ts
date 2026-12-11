// 模拟编辑工作流定义 (?agmock): 三份原文 (deploy 写错), 校验只做浏览器里能做的一小套 (JSON 语法, 名字, 步骤种类, 命令里的模板), 保存 / 删除改内存
import type { WfDef, WfProblem, WfStepKind } from "./workflow";
import type { WfPreview } from "./workflow-edit";

const DIR = ".hxoa/workflows/";
const KINDS = ["command", "agent", "ask", "sleep"];
const NAME_RE = /^[\w.-]{1,40}$/;
const TRIGGER_TXT: Record<string, string> = { manual: "手动", issues: "新 issue", pullRequests: "新 PR" };
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const sources: Record<string, string> = {
  "triage-bug.json": j({ name: "triage-bug", title: "新 bug 分诊", triggers: [{ kind: "manual" }, { kind: "issues", labels: ["bug"] }], steps: [{ name: "test", kind: "command", run: "npm test" }, { name: "analyze", kind: "agent", prompt: "看测试结果, 找原因:\n{{steps.test.result}}" }, { name: "approve", kind: "ask", title: "按这个方案修吗?", choices: ["修", "先不修"] }, { name: "cooldown", kind: "sleep", sec: 5 }, { name: "fix", kind: "agent", prompt: "按方案修: {{steps.analyze.result}}" }] }),
  "nightly.json": j({ name: "nightly", title: "每晚跑测试", triggers: [{ kind: "manual" }, { kind: "schedule", at: "02:00" }], steps: [{ name: "install", kind: "command", run: "npm ci" }, { name: "test", kind: "command", run: "npm test" }, { name: "summary", kind: "agent", prompt: "总结失败:\n{{steps.test.result}}" }] }),
  "deploy.json": j({ name: "deploy", title: "部署", triggers: [{ kind: "manual" }], steps: [{ name: "build", kind: "command", run: "npm run build" }, { name: "ship", kind: "command", run: "wrangler deploy --tag {{steps.build.result}}" }] }),
};

type Obj = Record<string, unknown>;
const lineOf = (text: string, needle: string) => Math.max(1, text.split("\n").findIndex((l) => l.includes(needle)) + 1);
const trig = (t: Obj) => (t.kind === "schedule" ? (t.every ? `每 ${String(t.every)}` : `每天 ${String(t.at)}`) : (TRIGGER_TXT[String(t.kind)] ?? String(t.kind)) + (Array.isArray(t.labels) && t.labels.length ? ` (标签 ${t.labels.join(", ")})` : ""));

function check(text: string, file?: string, all?: WfDef[]): { def?: WfPreview; problems: Omit<WfProblem, "file">[] } {
  if (!text.trim()) throw new Error("定义是空的");
  let o: Obj;
  try {
    o = JSON.parse(text) as Obj;
  } catch (e) {
    const pos = /position (\d+)/.exec((e as Error).message);
    return { problems: [{ message: `JSON 写错了: ${(e as Error).message}`, ...(pos ? { line: text.slice(0, Number(pos[1])).split("\n").length } : {}) }] };
  }
  const problems: Omit<WfProblem, "file">[] = [];
  const name = String(o.name ?? "");
  if (!NAME_RE.test(name)) problems.push({ line: lineOf(text, '"name"'), message: "name 只能是字母数字 . _ -, 最长 40" });
  const steps = Array.isArray(o.steps) ? (o.steps as Obj[]) : [];
  if (!steps.length) problems.push({ line: lineOf(text, '"steps"'), message: "steps 至少要有一步" });
  for (const s of steps) {
    if (!KINDS.includes(String(s.kind))) problems.push({ line: lineOf(text, `"${String(s.kind)}"`), message: `步骤 kind 只能是 ${KINDS.join(" / ")}` });
    if (s.kind === "command" && String(s.run ?? "").includes("{{")) problems.push({ line: lineOf(text, String(s.run)), message: "命令里不能写模板, 用环境变量 WF_ISSUE_TITLE, WF_STEP_<名字>_RESULT 等" });
  }
  const other = all?.find((d) => d.name === name && d.file !== (file ? DIR + file : undefined));
  if (other) problems.push({ line: 1, message: `工作流名重复: ${name} (已在 ${other.file})` });
  if (problems.length) return { problems };
  const triggers = (Array.isArray(o.triggers) ? (o.triggers as Obj[]) : [{ kind: "manual" }]).map(trig);
  const plan = steps.map((s) => ({ name: String(s.name), kind: String(s.kind) as WfStepKind }));
  return { problems, def: { name, title: typeof o.title === "string" ? o.title : name, triggers, manual: triggers.includes("手动"), steps: plan.length, file: file ? DIR + file : undefined, plan } };
}

const base = (f: unknown) => String(f ?? "").split("/").pop() ?? "";

/** 返回 undefined 表示不是编辑的方法 */
export function mockWorkflowEdit(m: string, p: Obj, defs: WfDef[], problems: WfProblem[]): unknown {
  const sync = (file: string) => {
    const r = check(sources[file] ?? "{}", file, defs);
    const at = defs.findIndex((d) => d.file === DIR + file);
    if (at >= 0) defs.splice(at, 1);
    for (let i = problems.length - 1; i >= 0; i--) if (problems[i]!.file === DIR + file) problems.splice(i, 1);
    if (sources[file] === undefined) return;
    if (r.def) defs.push({ name: r.def.name, title: r.def.title, triggers: r.def.triggers, manual: r.def.manual, steps: r.def.steps, file: DIR + file });
    else problems.push(...r.problems.map((x) => ({ file: DIR + file, ...x })));
  };
  switch (m) {
    case "workflow/source": {
      const f = base(p.file);
      if (sources[f] === undefined) throw new Error(`没有这个文件: ${DIR}${f}`);
      return { file: DIR + f, text: sources[f] };
    }
    case "workflow/check":
      return check(String(p.text ?? ""), p.file ? base(p.file) : undefined, defs);
    case "workflow/save": {
      const text = String(p.text ?? "");
      const given = p.file ? base(p.file) : "";
      const r = check(text, given || undefined, defs);
      if (!r.def) return { saved: false, problems: r.problems };
      const f = given || `${r.def.name}.json`;
      if (given && typeof p.base === "string" && sources[f] !== p.base) throw new Error("文件在别处被改过, 重新打开再改");
      if (!given && sources[f] !== undefined) throw new Error(`已有 ${DIR}${f}, 换个工作流名`);
      sources[f] = text;
      sync(f);
      return { saved: true, file: DIR + f, problems: [], def: r.def };
    }
    case "workflow/delete": {
      const f = base(p.file);
      delete sources[f];
      sync(f);
      return { deleted: true, file: DIR + f };
    }
    default:
      return undefined;
  }
}
