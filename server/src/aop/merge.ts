import type { AopFieldDef, AopPointDef, AopWrite } from "@hx-aioa/protocol";

// 切面交给 next 的入参与返回的结果按登记表契约合并 (设计 docs/design/aop.md 第 3.3 节): 宿主不信切面给的整份
export type MergeSpec = { point: string; def?: AopPointDef };
export type MergeAspect = { plugin: string; writes?: readonly AopWrite[] };
type Side = "in" | "out";
type Obj = Record<string, unknown>;

const IN = "in";
const isStr = (v: unknown): v is string => typeof v === "string";
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const has = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** 越界改动只还原并记一次, 不中断链。 */
export function aopWarn(point: string, plugin: string, what: string): void {
  console.error(`切面 ${plugin} 在 ${point} 上${what}, 已还原`);
}

/** 点分路径取值 (grant.uid); 中途不是对象就是 undefined。 */
export function pathOf(x: unknown, path: string | undefined): unknown {
  if (!path) return undefined;
  let cur: unknown = x;
  for (const k of path.split(".")) cur = isObj(cur) ? cur[k] : undefined;
  return cur;
}

/** 入参归属哪些插件 (claim 路径的值, 字符串或数组); 取不到为空。 */
export function claimOf(def: AopPointDef | undefined, input: unknown): string[] {
  const v = pathOf(input, def?.claim);
  const all = Array.isArray(v) ? v : [v];
  return [...new Set(all.filter((p): p is string => isStr(p) && p !== ""))];
}

/** 契约类型粗查: 基本类型, 数组 (以 [] 结尾), 可选 (以 ? 结尾); 别的类型只要不是 null 的值就算。 */
export function typeOk(type: string, v: unknown): boolean {
  const opt = type.endsWith("?");
  const t = opt ? type.slice(0, -1) : type;
  if (v === undefined) return opt;
  if (t.endsWith("[]")) return Array.isArray(v);
  if (t === "string" || t === "number" || t === "boolean") return typeof v === t;
  return v !== null || t.includes("null");
}

const keyOf = (v: unknown) => (isObj(v) && "id" in v ? `id:${JSON.stringify(v.id)}` : JSON.stringify(v));
const allows = (set: readonly unknown[] | true | undefined, v: unknown) => set === true || (!!set && set.some((s) => same(s, v) || (isObj(v) && "id" in v && same(s, v.id))));

/** list 字段: 多出来的只收 add 里的, 少掉的只收 remove 里的, 去重; 声明了 set 就整组收。 */
function mergeList(base: unknown, prop: unknown, w: AopWrite | undefined): { v: unknown; bad: boolean } {
  if (w?.set) return { v: prop, bad: false };
  if (!Array.isArray(base) || !Array.isArray(prop)) return { v: base, bad: !same(base, prop) };
  const was = new Set(base.map(keyOf));
  const now = new Set(prop.map(keyOf));
  const kept = base.filter((b) => now.has(keyOf(b)) || !allows(w?.remove, b));
  const added = prop.filter((p) => !was.has(keyOf(p)) && allows(w?.add, p));
  const bad = base.some((b) => !now.has(keyOf(b)) && !allows(w?.remove, b)) || prop.some((p) => !was.has(keyOf(p)) && !allows(w?.add, p));
  const seen = new Set<string>();
  return { v: [...kept, ...added].filter((x) => !seen.has(keyOf(x)) && !!seen.add(keyOf(x))), bad };
}

/** trail 字段: 每层追加一句 "<插件 id>: <原因>", 不覆盖。 */
function mergeTrail(base: unknown, prop: unknown, plugin: string): unknown {
  if (same(base, prop) || prop === undefined) return base;
  if (Array.isArray(base)) return [...base, ...(Array.isArray(prop) ? prop.filter((p) => !base.some((b) => same(b, p))) : [`${plugin}: ${String(prop)}`])];
  if (isStr(base) && isStr(prop) && prop.startsWith(base)) return prop;
  const line = `${plugin}: ${String(prop)}`;
  return isStr(base) && base ? `${base}; ${line}` : line;
}

/**
 * 合并一侧: base 是切面收到的入参 (或 next 给的结果), prop 是它交出来的; legacy 是没声明 mode / writes 的旧切面, writes 视为全部非 ctx 字段。
 * ctx 一律换回原值; scalar 只收 writes 声明 set 的; list 按 add / remove 收; trail 追加; 契约外的字段旧切面照收, 声明过的切面不收。
 */
export function mergeSide<T>(spec: MergeSpec, a: MergeAspect, side: Side, base: T, prop: unknown, legacy: boolean): T {
  const fields: Record<string, AopFieldDef> | undefined = spec.def?.[side === IN ? "input" : "output"];
  const whole = a.writes?.some((w) => w.field === "out" && w.set);
  if (!isObj(base) || !isObj(prop)) {
    if (legacy || whole || !spec.def) return prop as T;
    if (!same(base, prop)) aopWarn(spec.point, a.plugin, `改了整份${side === IN ? "入参" : "结果"}却没声明`);
    return base;
  }
  if (!spec.def) return (legacy ? prop : base) as T;
  const out: Obj = {};
  const put = (k: string, v: unknown) => {
    if (v !== undefined) out[k] = v;
  };
  for (const k of new Set([...Object.keys(base), ...Object.keys(prop)])) {
    const f = fields?.[k];
    const b = base[k];
    const p = has(prop, k) ? prop[k] : undefined;
    const w = a.writes?.find((x) => x.field === `${side}.${k}`);
    if (!f) {
      if (!legacy && !same(b, p)) aopWarn(spec.point, a.plugin, ` 改了契约外的 ${side}.${k}`);
      put(k, legacy ? p : b);
    } else if (f.kind === "ctx") {
      if (!same(b, p)) aopWarn(spec.point, a.plugin, ` 改了只读的 ${side}.${k}`);
      put(k, b);
    } else if (f.kind === "trail") put(k, mergeTrail(b, p, a.plugin));
    else if (legacy) put(k, p);
    else if (f.kind === "list") {
      const m = mergeList(b, p, w);
      if (m.bad) aopWarn(spec.point, a.plugin, ` 越界改了 ${side}.${k}`);
      put(k, m.v);
    } else {
      const ok = !!w?.set && typeOk(f.type, p);
      if (!ok && !same(b, p)) aopWarn(spec.point, a.plugin, ` 改了没声明的 ${side}.${k}`);
      put(k, ok ? p : b);
    }
  }
  return out as T;
}
