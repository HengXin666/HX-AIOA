// Agent 的提问表单 (ACP elicitation, 对齐 t3code packages/provider-acp elicitationForm.ts): 探针转来的 elicitation/create (v1: session/elicitation),
// 网页按 requestedSchema 画表单, 回 {action: accept, content} / decline / cancel (v1 的外包一层由探针做, 网页只回 v2 形状)
export const ELICIT_METHODS: ReadonlySet<string> = new Set(["elicitation/create", "session/elicitation", "_session/elicitation"]);
export const ACCEPT = "accept";
export const DECLINE = "decline";
export const CANCEL = "cancel";
export type ElicitAction = typeof ACCEPT | typeof DECLINE | typeof CANCEL;
export type ElicitResult = { action: ElicitAction; content?: Record<string, string | number | boolean | string[]> };

export type FieldKind = "text" | "number" | "integer" | "bool" | "choice" | "multi";
export type Field = { name: string; label: string; kind: FieldKind; desc?: string; required: boolean; options?: { value: string; label: string }[]; def?: unknown; min?: number; max?: number };
// 等回答的一次提问: id 是 Agent 的请求 id (网页原样回包)
export type Elicit = { id: string | number; message: string; fields: Field[]; seq: number };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

// 单选: enum (+ enumNames) 或 oneOf [{const, title}]; 多选: type array, items 同上
function choices(p: Record<string, unknown>): { value: string; label: string }[] | undefined {
  const names = Array.isArray(p.enumNames) ? p.enumNames : [];
  if (Array.isArray(p.enum)) return p.enum.map((v, i) => ({ value: String(v), label: str(names[i]) ?? String(v) }));
  const one = Array.isArray(p.oneOf) ? p.oneOf : Array.isArray(p.anyOf) ? p.anyOf : null;
  return one?.map((o) => ({ value: String(obj(o).const ?? ""), label: str(obj(o).title) ?? String(obj(o).const ?? "") }));
}

/** requestedSchema (扁平 object, 规范只许基本类型) -> 表单字段; 认不出的类型当文字 */
export function fieldsOf(schema: unknown): Field[] {
  const s = obj(schema);
  const req = new Set(Array.isArray(s.required) ? s.required.map(String) : []);
  return Object.entries(obj(s.properties)).map(([name, raw]) => {
    const p = obj(raw);
    const base = { name, label: str(p.title) ?? name, desc: str(p.description), required: req.has(name), def: p.default };
    if (p.type === "array") return { ...base, kind: "multi" as const, options: choices(obj(p.items)) ?? [] };
    const opts = choices(p);
    if (opts) return { ...base, kind: "choice" as const, options: opts };
    if (p.type === "boolean") return { ...base, kind: "bool" as const };
    if (p.type === "number" || p.type === "integer") return { ...base, kind: p.type === "integer" ? ("integer" as const) : ("number" as const), min: num(p.minimum), max: num(p.maximum) };
    return { ...base, kind: "text" as const };
  });
}

/** 一条 Agent 请求是不是提问 (只认表单模式; url 模式探针已直接拒) */
export function elicitOf(m: { id?: unknown; method?: string; params?: unknown }, seq: number): Elicit | null {
  if (!m.method || !ELICIT_METHODS.has(m.method) || (typeof m.id !== "string" && typeof m.id !== "number")) return null;
  const p = obj(m.params);
  if (p.mode === "url") return null;
  return { id: m.id, message: str(p.message) ?? "Agent 有个问题", fields: fieldsOf(p.requestedSchema), seq };
}

export type Values = Record<string, string | boolean | string[]>;

/** 表单初值: schema 的 default, 布尔默认 false, 多选默认空 */
export function initial(fields: readonly Field[]): Values {
  const v: Values = {};
  for (const f of fields) {
    if (f.kind === "bool") v[f.name] = f.def === true;
    else if (f.kind === "multi") v[f.name] = Array.isArray(f.def) ? f.def.map(String) : [];
    else v[f.name] = f.def === undefined ? "" : String(f.def);
  }
  return v;
}

/** 校验并转成回包: 有错返回 {err} (字段名 -> 说明) */
export function accept(fields: readonly Field[], v: Values): { result: ElicitResult } | { err: Record<string, string> } {
  const content: NonNullable<ElicitResult["content"]> = {};
  const err: Record<string, string> = {};
  for (const f of fields) {
    const x = v[f.name];
    if (f.kind === "bool") {
      content[f.name] = x === true;
      continue;
    }
    if (f.kind === "multi") {
      const arr = Array.isArray(x) ? x : [];
      if (f.required && !arr.length) err[f.name] = "至少选一项";
      else if (arr.length) content[f.name] = arr;
      continue;
    }
    const s = typeof x === "string" ? x.trim() : "";
    if (!s) {
      if (f.required) err[f.name] = "必填";
      continue;
    }
    if (f.kind === "number" || f.kind === "integer") {
      const n = Number(s);
      if (!Number.isFinite(n) || (f.kind === "integer" && !Number.isInteger(n))) err[f.name] = f.kind === "integer" ? "要填整数" : "要填数字";
      else if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) err[f.name] = `范围 ${f.min ?? "-∞"} 到 ${f.max ?? "∞"}`;
      else content[f.name] = n;
      continue;
    }
    content[f.name] = s;
  }
  return Object.keys(err).length ? { err } : { result: { action: ACCEPT, content } };
}

const ACTION_ZH: Record<string, string> = { [ACCEPT]: "已回答", [DECLINE]: "已拒绝回答", [CANCEL]: "已取消" };

/** 回包记成时间线的一行: "已回答 · 问题" / "已拒绝回答 · 问题"; v1 回包外面包了一层 action */
export function answerText(message: string, r: unknown, error?: boolean): string {
  const a = obj(r).action;
  const action = typeof a === "string" ? a : str(obj(a).action);
  return `${error ? "提问出错" : (ACTION_ZH[action ?? ""] ?? ACTION_ZH[CANCEL])} · ${message}`;
}
