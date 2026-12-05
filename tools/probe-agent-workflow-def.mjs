// 工作流定义 (照 t3code workflows 的概念, 只取声明式部分): 项目仓库里的 .hxoa/workflows/*.json, 不跑任意代码
// 这里管: 读定义, 校验 (问题带文件与行号), 触发器的中文说明, 模板变量替换
import fs from "node:fs";
import path from "node:path";

export const DEFS_DIR = [".hxoa", "workflows"];
export const EXT = ".json";
const UTF8 = "utf8";
const NAME_RE = /^[\w.-]{1,40}$/;
const STEP_RE = /^[\w-]{1,40}$/;
const INSTANCE_RE = /^[\w.-]{1,40}$/;
const EVERY_RE = /^(\d{1,4})(m|h|d)$/;
const AT_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const TPL_RE = /\{\{\s*([\w.-]+)\s*\}\}/g;
const TPL_OPEN = "{{";
const MIN_MS = 60_000;
export const UNIT_MS = { m: MIN_MS, h: 60 * MIN_MS, d: 1440 * MIN_MS };
const UNIT_TXT = { m: "分钟", h: "小时", d: "天" };
const WEEK_TXT = ["", "一", "二", "三", "四", "五", "六", "日"];
export const TRIGGER = { manual: "manual", schedule: "schedule", issues: "issues", pulls: "pullRequests" };
export const KIND = { command: "command", agent: "agent", ask: "ask", sleep: "sleep" };
const TIMEOUT_SEC = [1, 86_400];
const SLEEP_SEC = [0, 7 * 86_400];
const CHOICES_MAX = 10;
const LABELS_MAX = 10;
const TEXT_MAX = 20_000;
const FILES_MAX = 100;
export const FILE_BYTES = 256 * 1024;
const RESULT = "result";
const STEPS = "steps";
const INPUT = "input";
// {{issue.x}} 与 {{pr.x}} 都指触发这次运行的那条 issue / PR
const SUBJECTS = ["issue", "pr"];
const SUBJECT_KEYS = ["number", "title", "body", "url"];

const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.trim().length > 0;
const join = (p, k) => (p === "" ? String(k) : `${p}.${k}`);

// JSON 行号表: 路径 (如 steps.1.kind) -> 键所在行。文本已过 JSON.parse, 这里只扫结构
function lineMap(text) {
  const map = new Map();
  let i = 0;
  let line = 1;
  const skip = () => {
    while (i < text.length && /\s/.test(text[i])) {
      if (text[i] === "\n") line += 1;
      i += 1;
    }
  };
  const str = () => {
    const start = i;
    i += 1;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    i += 1;
    return JSON.parse(text.slice(start, i));
  };
  const value = (p, at) => {
    skip();
    map.set(p, at ?? line);
    const c = text[i];
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      i += 1;
      for (let n = 0; ; n += 1) {
        skip();
        if (text[i] === close || i >= text.length) return void (i += 1);
        if (text[i] === ",") {
          i += 1;
          skip();
        }
        if (c === "[") {
          value(join(p, n));
          continue;
        }
        const keyLine = line;
        const k = str();
        skip();
        i += 1;
        value(join(p, k), keyLine);
      }
    }
    if (c === '"') return void str();
    while (i < text.length && !/[\s,\]}]/.test(text[i])) i += 1;
  };
  value("", 1);
  return map;
}

function lineOf(map, p) {
  for (let q = p; ; q = q.includes(".") ? q.slice(0, q.lastIndexOf(".")) : "") {
    if (map.has(q)) return map.get(q);
    if (q === "") return 1;
  }
}

// JSON 语法错的行号: 新版 Node 消息里带 (line N column M), 旧版只有 position
function parseLine(text, msg) {
  const ln = /line (\d+)/.exec(msg);
  if (ln) return Number(ln[1]);
  const pos = /position (\d+)/.exec(msg);
  if (!pos && /end of JSON/.test(msg)) return text.trimEnd().split("\n").length;
  return pos ? text.slice(0, Number(pos[1])).split("\n").length : undefined;
}

function checkTrigger(t, add) {
  if (!isObj(t)) return void add("", "触发器要是对象");
  if (t.kind === TRIGGER.manual) return { kind: t.kind };
  if (t.kind === TRIGGER.schedule) {
    if (t.every !== undefined) {
      const m = EVERY_RE.exec(String(t.every));
      if (!m || Number(m[1]) < 1) return void add("every", `every 写成 30m / 1h / 1d 这样, 现在是 ${JSON.stringify(t.every)}`);
      return { kind: t.kind, every: t.every };
    }
    if (!AT_RE.test(String(t.at ?? ""))) return void add(t.at === undefined ? "" : "at", "定时要写 every (如 1h) 或 at (如 09:00)");
    const r = { kind: t.kind, at: t.at };
    if (t.weekdays !== undefined) {
      const ok = Array.isArray(t.weekdays) && t.weekdays.length > 0 && t.weekdays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7);
      if (!ok) return void add("weekdays", "weekdays 是 1..7 的数组 (1 是周一, 7 是周日)");
      r.weekdays = [...new Set(t.weekdays)].sort();
    }
    return r;
  }
  if (t.kind === TRIGGER.issues || t.kind === TRIGGER.pulls) {
    const labels = t.labels ?? [];
    const ok = Array.isArray(labels) && labels.length <= LABELS_MAX && labels.every((l) => isText(l) && !l.startsWith("-") && !l.includes(","));
    if (!ok) return void add("labels", `labels 是标签名数组 (最多 ${LABELS_MAX} 个, 不以 - 开头, 不带逗号)`);
    return { kind: t.kind, labels: labels.map((l) => l.trim()) };
  }
  add("kind", `触发器 kind 只能是 ${Object.values(TRIGGER).join(" / ")}`);
}

// 模板里的变量: 只认 issue/pr 字段, 之前步骤的结果, 启动时的输入
function checkRefs(text, seen, add, key) {
  for (const [, v] of text.matchAll(TPL_RE)) {
    const [head, a, b] = v.split(".");
    if (SUBJECTS.includes(head) && SUBJECT_KEYS.includes(a) && b === undefined) continue;
    if (head === INPUT && a && b === undefined) continue;
    if (head === STEPS && b === RESULT && v.split(".").length === 3) {
      if (!seen.has(a)) add(key, `{{${v}}} 引用的步骤 ${a} 不在这一步之前`);
      continue;
    }
    add(key, `不认识的模板变量 {{${v}}}`);
  }
}

function checkStep(s, seen, add) {
  if (!isObj(s)) return void add("", "每一步要是对象");
  const step = { name: String(s.name ?? ""), kind: s.kind };
  if (!STEP_RE.test(step.name)) add("name", "步骤 name 只能是字母数字 _ -, 最长 40");
  else if (seen.has(step.name)) add("name", `步骤名重复: ${step.name}`);
  const text = (k, max = TEXT_MAX) => {
    if (!isText(s[k])) return void add(k, `${step.kind} 步骤要写 ${k}`);
    if (s[k].length > max) return void add(k, `${k} 太长 (最多 ${max} 字)`);
    return s[k];
  };
  const range = (k, [lo, hi]) => {
    const n = s[k];
    if (typeof n !== "number" || !Number.isInteger(n) || n < lo || n > hi) return void add(k, `${k} 要是 ${lo}..${hi} 的整数`);
    return n;
  };
  switch (s.kind) {
    case KIND.command: {
      step.run = text("run");
      // 命令走 shell, 模板拼进去会被 issue 标题之类注入; 改用环境变量
      if (step.run?.includes(TPL_OPEN)) add("run", "命令里不能写模板, 用环境变量 WF_ISSUE_TITLE, WF_STEP_<名字>_RESULT 等");
      if (s.cwd !== undefined) {
        const rel = typeof s.cwd === "string" ? path.normalize(s.cwd) : "";
        if (!rel || path.isAbsolute(s.cwd) || rel.split(path.sep)[0] === "..") add("cwd", "cwd 是项目里的相对目录");
        else step.cwd = s.cwd;
      }
      if (s.timeoutSec !== undefined) step.timeoutSec = range("timeoutSec", TIMEOUT_SEC);
      break;
    }
    case KIND.agent:
      step.prompt = text("prompt");
      if (step.prompt) checkRefs(step.prompt, seen, add, "prompt");
      if (s.instance !== undefined) {
        if (INSTANCE_RE.test(String(s.instance))) step.instance = s.instance;
        else add("instance", "instance 是 Agent 实例 id");
      }
      break;
    case KIND.ask: {
      step.title = text("title");
      if (step.title) checkRefs(step.title, seen, add, "title");
      const c = s.choices;
      const ok = Array.isArray(c) && c.length > 0 && c.length <= CHOICES_MAX && c.every(isText) && new Set(c).size === c.length;
      if (ok) step.choices = c.map(String);
      else add("choices", `choices 是 1..${CHOICES_MAX} 个不重复的选项`);
      break;
    }
    case KIND.sleep:
      step.sec = range("sec", SLEEP_SEC);
      break;
    default:
      add("kind", `步骤 kind 只能是 ${Object.values(KIND).join(" / ")}`);
  }
  return step;
}

// 校验一个解析好的定义; 有问题就 add(路径, 说明), 返回规整后的定义
function validate(obj, add) {
  if (!isObj(obj)) return void add("", "定义要是一个 JSON 对象");
  const def = { name: String(obj.name ?? ""), triggers: [], steps: [] };
  if (!NAME_RE.test(def.name)) add("name", "name 只能是字母数字 . _ -, 最长 40");
  if (obj.title !== undefined) {
    if (typeof obj.title === "string") def.title = obj.title.trim().slice(0, 120);
    else add("title", "title 要是字符串");
  }
  const trig = obj.triggers ?? [{ kind: TRIGGER.manual }];
  if (!Array.isArray(trig)) add("triggers", "triggers 要是数组");
  else trig.forEach((t, i) => {
    const r = checkTrigger(t, (k, m) => add(join(`triggers.${i}`, k), m));
    if (r) def.triggers.push(r);
  });
  if (!Array.isArray(obj.steps) || obj.steps.length === 0) return void add(STEPS, "steps 至少要有一步");
  const seen = new Set();
  obj.steps.forEach((s, i) => {
    def.steps.push(checkStep(s, seen, (k, m) => add(join(`${STEPS}.${i}`, k), m)));
    if (isObj(s) && typeof s.name === "string") seen.add(s.name);
  });
  return def;
}

/** 校验一份定义原文: { def?, lines?, problems: [{line?, message}] }; 没问题才给 def */
export function parseDef(text) {
  const problems = [];
  const bad = (message, line) => problems.push({ ...(line ? { line } : {}), message });
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    bad(`JSON 写错了: ${e.message}`, parseLine(text, e.message));
    return { problems };
  }
  const lines = lineMap(text);
  const def = validate(obj, (p, m) => bad(m, lineOf(lines, p)));
  return def && !problems.length ? { def, lines, problems } : { problems };
}

/** 读项目的全部定义: { defs, problems: [{file, line?, message}] }; 有问题的定义不进 defs */
export function readDefs(cwd) {
  const dir = path.join(cwd, ...DEFS_DIR);
  const out = { defs: [], problems: [] };
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(EXT)).sort();
  } catch {
    return out;
  }
  const names = new Map();
  for (const f of files.slice(0, FILES_MAX)) {
    const file = [...DEFS_DIR, f].join("/");
    const bad = (message, line) => out.problems.push({ file, ...(line ? { line } : {}), message });
    let text;
    try {
      if (fs.statSync(path.join(dir, f)).size > FILE_BYTES) {
        bad(`文件太大 (最多 ${FILE_BYTES / 1024} KB)`);
        continue;
      }
      text = fs.readFileSync(path.join(dir, f), UTF8);
    } catch (e) {
      bad(`读不了: ${e.message}`);
      continue;
    }
    const r = parseDef(text);
    for (const x of r.problems) out.problems.push({ file, ...x });
    const def = r.def;
    if (!def) continue;
    if (names.has(def.name)) {
      bad(`工作流名重复: ${def.name} (已在 ${names.get(def.name)})`, lineOf(r.lines, "name"));
      continue;
    }
    names.set(def.name, file);
    out.defs.push({ ...def, file });
  }
  if (files.length > FILES_MAX) out.problems.push({ file: DEFS_DIR.join("/"), message: `定义太多, 只读前 ${FILES_MAX} 个` });
  return out;
}

/** 触发器的中文说明, 给页面直接显示 */
export function triggerText(t) {
  switch (t.kind) {
    case TRIGGER.schedule: {
      if (t.every) {
        const [, n, u] = EVERY_RE.exec(t.every);
        return `每 ${Number(n)} ${UNIT_TXT[u]}`;
      }
      return t.weekdays ? `每周${t.weekdays.map((d) => WEEK_TXT[d]).join("/")} ${t.at}` : `每天 ${t.at}`;
    }
    case TRIGGER.issues:
    case TRIGGER.pulls: {
      const what = t.kind === TRIGGER.issues ? "新 issue" : "新 PR";
      return t.labels?.length ? `${what} (标签 ${t.labels.join(", ")})` : what;
    }
    default:
      return "手动";
  }
}

/** every 的毫秒数 */
export function everyMs(every) {
  const [, n, u] = EVERY_RE.exec(every);
  return Number(n) * UNIT_MS[u];
}

/** 页面用的定义摘要 */
export function defView(def) {
  return {
    name: def.name,
    title: def.title || def.name,
    file: def.file,
    triggers: def.triggers.map(triggerText),
    manual: def.triggers.some((t) => t.kind === TRIGGER.manual),
    steps: def.steps.length,
  };
}

/** 模板替换: 不认识的变量原样留着 */
export function render(text, run) {
  return String(text).replace(TPL_RE, (all, v) => {
    const [head, a] = v.split(".");
    if (SUBJECTS.includes(head)) return run.subject ? String(run.subject[a] ?? "") : "";
    if (head === INPUT) return String(run.input?.[a] ?? "");
    if (head === STEPS) return String(run.steps.find((s) => s.name === a)?.result ?? "");
    return all;
  });
}

/** 给命令步骤的环境变量: WF_RUN_ID, WF_ISSUE_TITLE, WF_INPUT_X, WF_STEP_X_RESULT 等 */
export function templateEnv(run) {
  const key = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const env = { WF_RUN_ID: run.runId, WF_WORKFLOW: run.workflow };
  if (run.subject) for (const k of SUBJECT_KEYS) env[`WF_ISSUE_${key(k)}`] = String(run.subject[k] ?? "");
  for (const [k, v] of Object.entries(run.input ?? {})) env[`WF_INPUT_${key(k)}`] = String(v);
  for (const s of run.steps) if (s.status === "completed") env[`WF_STEP_${key(s.name)}_RESULT`] = String(s.result ?? "");
  return env;
}
