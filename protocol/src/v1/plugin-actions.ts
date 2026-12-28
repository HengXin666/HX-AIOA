import { API_V1 } from "./constants";

// 插件通用动作 (#1170): 清单 contributes.actions 声明, 内核一个口列出与执行, Agent 经 hxaioa plugin 与 MCP 用; 切点 plugin.action.run
export const ACTIONS_POINT = "actions";
export const PATH_PLUGIN_ACTIONS = `${API_V1}/plugin-actions`;
export const PATH_PLUGIN_ACTION = `${API_V1}/plugin-actions/{id}/{action}`;
// 外接令牌 (ctx) 的同一套动作 (#1170): 要 read, 列只读动作与令牌颁发时放行的写动作 (grant.actions, #2273), 按令牌颁发人的账号算启用
export const PATH_CTX_PLUGIN_ACTIONS = `${API_V1}/ctx/plugin-actions`;
export const PATH_CTX_PLUGIN_ACTION = `${API_V1}/ctx/plugin-actions/{id}/{action}`;
export const ACTION_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type ActionMethod = (typeof ACTION_METHODS)[number];
export const ACTION_FIELD_TYPES = ["string", "integer", "number", "boolean", "object", "array"] as const;
export type ActionFieldType = (typeof ACTION_FIELD_TYPES)[number];
export type ActionField = { type: ActionFieldType; description?: string; enum?: (string | number)[] };
// 入参是 JSON Schema 的子集: 一层 object, 字段类型与说明, 必填
export type ActionInput = { type: "object"; properties: Record<string, ActionField>; required?: string[] };
// 映射到插件自己登记的路由: path 里 {名字} 用同名入参填, GET / DELETE 其余入参进查询串, 其他方法进 JSON 正文; 不写 call 的由服务端插件代码 actions 实现
export type ActionCall = { method: ActionMethod; path: string };

/** 列给调用方的一条动作: action 是去掉插件前缀的短名, CLI 与 MCP 都用它。 */
export type PluginActionInfo = { plugin: string; name: string; action: string; title: string; summary?: string; write: boolean; input: ActionInput };
export type PluginActionList = { actions: PluginActionInfo[] };

const SUMMARY_MAX = 200;
const FIELD_MAX = 24;
const FIELD_RE = /^[a-z][a-zA-Z0-9_]{0,31}$/;
const CALL_PATH_RE = /^\/api\/v1\/[\w./:{}-]{1,200}$/;
const EMPTY_INPUT: ActionInput = { type: "object", properties: {} };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** 动作短名: 清单 id 去掉 "<插件 id>." 前缀。 */
export const actionName = (plugin: string, id: string): string => (id.startsWith(`${plugin}.`) ? id.slice(plugin.length + 1) : id);
export const inputOf = (v: unknown): ActionInput => (isObj(v) && isObj(v.properties) ? (v as ActionInput) : EMPTY_INPUT);
/** call.path 里的 {名字}。 */
export const callParams = (path: string): string[] => [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);

function inputError(v: unknown): string | null {
  if (!isObj(v) || v.type !== "object" || !isObj(v.properties)) return "input 要写成 {type: \"object\", properties: {...}}";
  const keys = Object.keys(v.properties);
  if (keys.length > FIELD_MAX) return `input 最多 ${FIELD_MAX} 个字段`;
  for (const k of keys) {
    const f = v.properties[k];
    if (!FIELD_RE.test(k)) return `input 字段名 ${k} 不合法`;
    if (!isObj(f) || !(ACTION_FIELD_TYPES as readonly unknown[]).includes(f.type)) return `input.${k} 的 type 只能是 ${ACTION_FIELD_TYPES.join("/")}`;
    if (f.description !== undefined && (typeof f.description !== "string" || f.description.length > SUMMARY_MAX)) return `input.${k}.description 最多 ${SUMMARY_MAX} 字`;
    if (f.enum !== undefined && !(Array.isArray(f.enum) && f.enum.every((x) => typeof x === "string" || typeof x === "number"))) return `input.${k}.enum 只能是字符串或数字`;
  }
  if (v.required !== undefined && !(Array.isArray(v.required) && v.required.every((r) => typeof r === "string" && keys.includes(r)))) return "input.required 只能写 properties 里的字段";
  return null;
}

/** 一条 actions 贡献的附加校验 (id 前缀由清单通用规则查); 返回错误文字。 */
export function actionError(c: Record<string, unknown>): string | null {
  if (typeof c.title !== "string" || !c.title.trim()) return "动作要写 title";
  if (c.summary !== undefined && (typeof c.summary !== "string" || c.summary.length > SUMMARY_MAX)) return `summary 最多 ${SUMMARY_MAX} 字`;
  if (c.write !== undefined && typeof c.write !== "boolean") return "write 是布尔";
  if (c.ext !== undefined && typeof c.ext !== "boolean") return "ext 是布尔";
  if (c.input !== undefined) {
    const e = inputError(c.input);
    if (e) return e;
  }
  if (c.call === undefined) return null;
  const call = c.call;
  if (!isObj(call) || !(ACTION_METHODS as readonly unknown[]).includes(call.method)) return `call.method 只能是 ${ACTION_METHODS.join("/")}`;
  if (typeof call.path !== "string" || !CALL_PATH_RE.test(call.path) || call.path.includes("..")) return "call.path 只能是本服务端 /api/v1/ 下的路径";
  const fields = Object.keys(inputOf(c.input).properties);
  const miss = callParams(call.path).find((p) => !fields.includes(p));
  return miss ? `call.path 的 {${miss}} 要在 input 里声明` : null;
}

// MCP 工具名只能是 [a-zA-Z0-9_-]{1,64}: 动作短名在本次列表里唯一就直接用, 撞名时加插件名后缀
export function mcpToolNames(list: PluginActionInfo[]): string[] {
  const count = new Map<string, number>();
  for (const a of list) count.set(a.action, (count.get(a.action) ?? 0) + 1);
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  return list.map((a) => safe(count.get(a.action) === 1 ? a.action : `${a.plugin.split(".").pop()}_${a.action}`));
}
