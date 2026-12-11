import type { AgentMode } from "./chat";
import { API_V1 } from "./constants";
import { PROMPT_DEFS } from "./prompt-defs";

// 提示词注册表 (#313): 按业务场景分组, 每条是一份从头读到尾的完整文档; 默认正文在 server/src/prompts/<id>.md, 主账号可在 #/me/prompts 覆盖
export const PROMPT_GROUPS = ["云 Agent · 定时巡群", "本地 Agent 与云 Agent · 用户触发", "提示与报错", "客户端", "探针"] as const;
export type PromptGroup = (typeof PROMPT_GROUPS)[number];
// required: 正文里必须留着, 删了功能就坏 (如登录命令里的密钥)
export type PromptVar = { name: string; desc: string; sample: string; required?: boolean };
// 一份文档里的一节: 正文用 "## <key> 标题" 分节, 各节单独发出 (如群通知, 报错)
export type PromptSection = { key: string; title: string; reader: string; vars: readonly PromptVar[] };
// gate: 默认正文改了要升核心 skill 大号 (check:plugins), 只给接入语; plain: 只认 {{变量}} 不认条件 (探针那边只做代入)
export type PromptDefIn = { id: string; title: string; group: PromptGroup; reader: string; vars: readonly PromptVar[]; sections?: readonly PromptSection[]; gate?: boolean; plain?: boolean };
// 版本门禁 (#313 定): check:plugins 报错, 提示词页, 文档都用这一句
export const PROMPT_VERSION_RULE =
  "提示词页的运行时覆盖不用升核心 skill 大号: 专属指令的版本是正文哈希, 覆盖一改版本就变, Agent 收到 guide 帧或群里的 \"指令更新\" 后重新拉取 (接入语没有版本, 主人重新复制发给 Agent 才用上)。随 skill 发版的仓库文件照旧走 check:plugins: server/src/prompts 里标了 gate 的接入语默认正文改了升核心 skill 大号, skills/hx-aioa 与 plugins/*/skill 改了升版本。";
export type PromptId = (typeof PROMPT_DEFS)[number]["id"];
export type PromptDef = PromptDefIn & { id: PromptId };
export { PROMPT_DEFS };

export const PATH_PROMPTS = `${API_V1}/prompts`;
export const PATH_PROMPT = `${API_V1}/prompts/{id}`;
export const PATH_PROMPT_ASSEMBLED = `${API_V1}/prompt-assembled`;
export const MAX_PROMPT_CHARS = 20000;

export type PromptOverride = { text: string; at: number; by: string };
// 列表一项: 生效正文 = 覆盖或默认; 预览 = 生效正文代入示例值
export type PromptItem = { def: PromptDef; default: string; override?: PromptOverride; effective: string; preview: string };
// 已失效的覆盖: 注册表里没了这条, 或与现在的变量对不上; 不再生效, 列出来让主人看见
export type PromptStale = { id: string; override: PromptOverride; reason: string };
export type PromptList = { prompts: PromptItem[]; stale: PromptStale[] };
export type PromptPut = { text: string };
// 某条提示词被改或恢复默认后, 广播给主账号的客户端
export type PromptsFrame = { t: "prompts"; item: PromptItem };

// 拼好的全文 (定时巡群的云 Agent): 选真实的云 Agent (?channel=&key=), 或示例群 (可带 ?plugin= 用已装插件的 prompt.md)
export type AssembleTarget = { channel: string; title: string; key: string; name: string; plugin?: string; mode?: AgentMode; skill: boolean };
export type AssemblePlugin = { id: string; name: string };
export type AssembledPart = { kind: "prompt"; id: PromptId; title: string } | { kind: "plugin"; id: string; name: string; source: string; text: string };
export type AssembledPrompt = { label: string; sample: boolean; guide: string; setup: string; parts: AssembledPart[]; targets: AssembleTarget[]; plugins: AssemblePlugin[] };

// 客户端替主人发给 Agent 的文字 (P2): 两端按服务端给的画, 不各存一份; issue 是未代入的模板, 由 Web 用 renderPrompt 代入
export const PATH_CLIENT_PROMPTS = `${API_V1}/client-prompts`;
export type TaskTemplate = { key: string; label: string; task: string };
// 接入语任务段的标题与两种占位, 客户端据此给复制前的提示 (#165)
export type SetupMarks = { mark: string; fill: string; keep: string };
export type ClientPrompts = { tasks: TaskTemplate[]; issue: string; marks: SetupMarks };

// 探针发给 Agent 的文字 (P3): 探针连上 Hub 时取, key 要带 probe:agent; 提示词 id -> 节名 -> 未代入的生效正文, 探针只代入 {{变量}}
export const PATH_PROBE_PROMPTS = `${API_V1}/probe-prompts`;
export const PROBE_GROUP: PromptGroup = "探针";
export type ProbePrompts = Record<string, Record<string, string>>;

const NAME = "[A-Za-z][A-Za-z0-9_]*";
const VAR_RE = new RegExp(`\\{\\{(${NAME})\\}\\}`, "g");
const TAG_RE = new RegExp(`\\{\\{(?:#if (!?)(${NAME})|(/if))\\}\\}`, "g");
const LOOSE_TAG = /\{\{\s*[#/]/g;
// 单独占一行的条件标记连同换行一起去掉, 文档里可以把 {{#if}} 与 {{/if}} 各写一行
const STANDALONE = new RegExp(`^[ \\t]*(\\{\\{(?:#if !?${NAME}|/if)\\}\\})[ \\t]*\\n`, "gm");
// 最里层的一段条件: 中间不再有 {{#if
const INNER_IF = new RegExp(`\\{\\{#if (!?)(${NAME})\\}\\}((?:(?!\\{\\{#if )[\\s\\S])*?)\\{\\{/if\\}\\}`, "g");
const SECTION_RE = /^## ([a-z][a-z0-9-]*)(?:[ \t][^\n]*)?$/gm;

export const promptDef = (id: string): PromptDef | undefined => PROMPT_DEFS.find((d) => d.id === id) as PromptDef | undefined;

/** 正文里出现的变量名 (含条件里的), 按首次出现排序。 */
export function promptVars(text: string): string[] {
  const names = [...text.matchAll(new RegExp(`\\{\\{(?:#if !?)?(${NAME})\\}\\}`, "g"))].map((m) => m[1]!);
  return [...new Set(names)];
}

/** 只代入 {{变量}}: 只换 vars 里有的, 代入的值不再扫描, 不认条件。 */
export function fillVars(text: string, vars: Record<string, string>): string {
  return text.replace(VAR_RE, (all, name: string) => (Object.hasOwn(vars, name) ? vars[name]! : all));
}

const truthy = (vars: Record<string, string>, name: string) => Object.hasOwn(vars, name) && vars[name] !== "";

/** 渲染模板: 先按变量取舍 {{#if 变量}}...{{/if}} ({{#if !变量}} 取反, 空串算没有), 再一遍代入 {{变量}}。 */
export function renderPrompt(text: string, vars: Record<string, string>): string {
  let s = text.replace(STANDALONE, "$1");
  for (let prev = ""; prev !== s; ) {
    prev = s;
    s = s.replace(INNER_IF, (_all, neg: string, name: string, body: string) => (truthy(vars, name) !== !!neg ? body : ""));
  }
  return fillVars(s, vars);
}

export type PromptPart = { key: string; head: string; body: string };

/** 分节文档: 按 "## <key> 标题" 切开; 第一节前面只能是空行。 */
export function promptSections(text: string): PromptPart[] | string {
  const heads = [...text.matchAll(SECTION_RE)];
  if (!heads.length) return "没有分节标题, 每节以 \"## <key> 标题\" 开头";
  if (text.slice(0, heads[0]!.index).trim()) return "第一节标题前面不能有正文";
  return heads.map((m, i) => {
    const end = heads[i + 1]?.index ?? text.length;
    const body = text.slice(m.index + m[0].length, end).replace(/^\n+|\n+$/g, "");
    return { key: m[1]!, head: m[0], body };
  });
}

const HEAD_KEY = /^## [a-z][a-z0-9-]*[ \t]*/;

/** 默认任务: 每节一条, 按钮名取节标题 (没写用注册表的), 任务是节的正文。 */
export function taskTemplates(text: string): TaskTemplate[] {
  const parts = promptSections(text);
  const secs = promptDef("task-templates")?.sections ?? [];
  if (typeof parts === "string") return [];
  return parts.map((p) => ({ key: p.key, label: p.head.replace(HEAD_KEY, "").trim() || (secs.find((s) => s.key === p.key)?.title ?? p.key), task: renderPrompt(p.body, {}) }));
}

/** 取分节文档里的一节并渲染; 节不在时为空串 (保存时已校验, 只有默认正文出错才会这样)。 */
export function renderSection(text: string, key: string, vars: Record<string, string> = {}): string {
  const parts = promptSections(text);
  const part = typeof parts === "string" ? undefined : parts.find((p) => p.key === key);
  return part ? renderPrompt(part.body, vars) : "";
}

/** 探针用的全部提示词: 每份分节文档拆成 节名 -> 未代入的正文。 */
export function probePrompts(text: (id: PromptId) => string): ProbePrompts {
  const defs = (PROMPT_DEFS as readonly PromptDef[]).filter((d) => d.group === PROBE_GROUP);
  return Object.fromEntries(defs.map((d) => {
    const parts = promptSections(text(d.id));
    return [d.id, typeof parts === "string" ? {} : Object.fromEntries(parts.map((p) => [p.key, p.body]))];
  }));
}

// 条件标记要成对, 只认 {{#if 变量}} {{#if !变量}} {{/if}}
function checkTags(text: string): string | null {
  const loose = (text.match(LOOSE_TAG) ?? []).length;
  const tags = [...text.matchAll(TAG_RE)];
  if (loose !== tags.length) return "条件写法不对, 只认 {{#if 变量}} / {{#if !变量}} ... {{/if}}";
  let depth = 0;
  for (const t of tags) {
    depth += t[3] ? -1 : 1;
    if (depth < 0) return "多了一个 {{/if}}";
  }
  return depth ? "有 {{#if}} 没有闭合, 少了 {{/if}}" : null;
}

function checkBody(text: string, vars: readonly PromptVar[]): string | null {
  const bad = checkTags(text);
  if (bad) return bad;
  const known = new Set(vars.map((v) => v.name));
  const used = promptVars(text);
  const unknown = used.filter((v) => !known.has(v));
  if (unknown.length) return `未知变量: ${unknown.map((v) => `{{${v}}}`).join(", ")}; 可用: ${[...known].map((v) => `{{${v}}}`).join(", ") || "无"}`;
  const missing = vars.filter((v) => v.required && !used.includes(v.name));
  return missing.length ? `缺少必填变量: ${missing.map((v) => `{{${v.name}}}`).join(", ")}` : null;
}

function checkSections(text: string, sections: readonly PromptSection[]): string | null {
  const parts = promptSections(text);
  if (typeof parts === "string") return parts;
  const keys = parts.map((p) => p.key);
  const want = sections.map((s) => s.key);
  const extra = keys.filter((k) => !want.includes(k));
  if (extra.length) return `未知的节: ${extra.join(", ")}; 应有: ${want.join(", ")}`;
  const lost = want.filter((k) => !keys.includes(k));
  if (lost.length) return `缺少节: ${lost.join(", ")}`;
  const twice = keys.find((k, i) => keys.indexOf(k) !== i);
  if (twice) return `节 ${twice} 写了两次`;
  for (const s of sections) {
    const part = parts.find((p) => p.key === s.key)!;
    if (!part.body.trim()) return `节 ${s.key} 是空的`;
    const bad = checkBody(part.body, s.vars);
    if (bad) return `节 ${s.key}: ${bad}`;
  }
  return null;
}

/** 保存前校验: 不能空, 不能太长, 条件要成对, 不能用没声明的变量, 必填变量都要在; 分节文档每节都要在。 */
export function checkPrompt(text: string, def: PromptDefIn): string | null {
  if (!text.trim()) return "正文不能为空";
  if (text.length > MAX_PROMPT_CHARS) return `正文最多 ${MAX_PROMPT_CHARS} 字`;
  if (def.plain && text.match(LOOSE_TAG)) return "这份只认 {{变量}}, 不能写 {{#if}} 条件";
  return def.sections ? checkSections(text, def.sections) : checkBody(text, def.vars);
}

const samples = (vars: readonly PromptVar[]) => Object.fromEntries(vars.map((v) => [v.name, v.sample]));

/** 用示例值渲染, 给页面预览; 分节文档逐节渲染, 保留标题。 */
export function promptPreview(text: string, def: PromptDefIn): string {
  if (!def.sections) return renderPrompt(text, samples(def.vars));
  const parts = promptSections(text);
  if (typeof parts === "string") return text;
  return parts.map((p) => `${p.head}\n${renderPrompt(p.body, samples(def.sections!.find((s) => s.key === p.key)?.vars ?? []))}`).join("\n\n");
}
