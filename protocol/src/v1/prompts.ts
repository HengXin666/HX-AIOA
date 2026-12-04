import { API_V1 } from "./constants";
import { PROMPT_DEFS } from "./prompt-defs";

// 提示词注册表 (#313): 每个发给 Agent 的提示词一条; 默认正文在 server/src/prompts/<id>.md, 主账号可在 #/me/prompts 覆盖
export const PROMPT_GROUPS = ["指令", "接入语", "插件", "提示与报错"] as const;
export type PromptGroup = (typeof PROMPT_GROUPS)[number];
// required: 正文里必须留着, 删了功能就坏 (如登录命令里的密钥)
export type PromptVar = { name: string; desc: string; sample: string; required?: boolean };
export type PromptDefIn = { id: string; title: string; group: PromptGroup; reader: string; vars: readonly PromptVar[] };
export type PromptId = (typeof PROMPT_DEFS)[number]["id"];
export type PromptDef = PromptDefIn & { id: PromptId };
export { PROMPT_DEFS };

export const PATH_PROMPTS = `${API_V1}/prompts`;
export const PATH_PROMPT = `${API_V1}/prompts/{id}`;
export const MAX_PROMPT_CHARS = 20000;

export type PromptOverride = { text: string; at: number; by: string };
// 列表一项: 生效正文 = 覆盖或默认; 预览 = 生效正文代入示例值
export type PromptItem = { def: PromptDef; default: string; override?: PromptOverride; effective: string; preview: string };
export type PromptList = { prompts: PromptItem[] };
export type PromptPut = { text: string };
// 某条提示词被改或恢复默认后, 广播给主账号的客户端
export type PromptsFrame = { t: "prompts"; item: PromptItem };

const VAR_RE = /\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g;

export const promptDef = (id: string): PromptDef | undefined => PROMPT_DEFS.find((d) => d.id === id) as PromptDef | undefined;

/** 正文里出现的变量名, 按首次出现排序。 */
export function promptVars(text: string): string[] {
  return [...new Set([...text.matchAll(VAR_RE)].map((m) => m[1]!))];
}

/** 一遍代入 {{变量}}: 只换 vars 里有的, 代入的值不再扫描。 */
export function renderPrompt(text: string, vars: Record<string, string>): string {
  return text.replace(VAR_RE, (all, name: string) => (Object.hasOwn(vars, name) ? vars[name]! : all));
}

/** 保存前校验: 不能空, 不能太长, 不能用没声明的变量, 必填变量都要在。 */
export function checkPrompt(text: string, def: PromptDefIn): string | null {
  if (!text.trim()) return "正文不能为空";
  if (text.length > MAX_PROMPT_CHARS) return `正文最多 ${MAX_PROMPT_CHARS} 字`;
  const known = new Set(def.vars.map((v) => v.name));
  const used = promptVars(text);
  const unknown = used.filter((v) => !known.has(v));
  if (unknown.length) return `未知变量: ${unknown.map((v) => `{{${v}}}`).join(", ")}; 可用: ${[...known].map((v) => `{{${v}}}`).join(", ") || "无"}`;
  const missing = def.vars.filter((v) => v.required && !used.includes(v.name));
  return missing.length ? `缺少必填变量: ${missing.map((v) => `{{${v.name}}}`).join(", ")}` : null;
}

/** 用示例值渲染, 给页面预览。 */
export const promptPreview = (text: string, def: PromptDefIn): string => renderPrompt(text, Object.fromEntries(def.vars.map((v) => [v.name, v.sample])));
