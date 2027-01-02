// 插件界面局部更新 (#2623) 的纯逻辑: 新界面按结构共享并进旧界面, 没变的子树沿用旧引用, React.memo 的节点就不重画

type Json = unknown;
type Obj = Record<string, Json>;

const isObj = (x: Json): x is Obj => {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return false;
  const p = Object.getPrototypeOf(x);
  return p === Object.prototype || p === null;
};

// 条目自带的身份: 节点的 key, 行与树的 id; 插入或换序时按它对上旧条目, 不按位置
const identOf = (x: Json): string | undefined => {
  if (!isObj(x)) return undefined;
  if (typeof x.key === "string") return `k:${x.key}`;
  if (typeof x.id === "string") return `i:${x.id}`;
  return undefined;
};

function shareArray(prev: Json[], next: Json[]): Json[] {
  const byId = new Map<string, Json>();
  for (const p of prev) {
    const id = identOf(p);
    if (id !== undefined && !byId.has(id)) byId.set(id, p);
  }
  let same = prev.length === next.length;
  const out = next.map((n, i) => {
    const id = identOf(n);
    const base = id !== undefined && byId.has(id) ? byId.get(id) : identOf(prev[i]) === undefined ? prev[i] : undefined;
    const v = base === undefined ? n : share(base, n);
    if (v !== prev[i]) same = false;
    return v;
  });
  return same ? prev : out;
}

function shareObj(prev: Obj, next: Obj): Obj {
  const keys = Object.keys(next);
  let same = keys.length === Object.keys(prev).length;
  const out: Obj = {};
  for (const k of keys) {
    const v = Object.prototype.hasOwnProperty.call(prev, k) ? share(prev[k], next[k]) : next[k];
    if (v !== prev[k] || !(k in prev)) same = false;
    out[k] = v;
  }
  return same ? prev : out;
}

function share(prev: Json, next: Json): Json {
  if (Object.is(prev, next)) return prev;
  if (Array.isArray(prev) && Array.isArray(next)) return shareArray(prev, next);
  if (isObj(prev) && isObj(next)) return shareObj(prev, next);
  return next;
}

/** 结构共享合并: 结果与 next 深相等; 相等的子树 (数组按 key / id 对上) 用 prev 的引用, 全相等时返回 prev 本身。 */
export function shareView<T>(prev: T | null | undefined, next: T): T {
  if (prev === null || prev === undefined) return next;
  return share(prev, next) as T;
}
