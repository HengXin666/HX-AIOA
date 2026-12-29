import { checkPluginView, VIEW_VERSION, type PluginView, type ViewNode } from "./plugin-view";
import { MAX_VIEW_PATCH, VIEW_OPTIMISTIC, viewKeyOk, type ViewPatch } from "./plugin-view-ext";

type O = Record<string, unknown>;
const isObj = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);

/** 回包的 patch: 1 到 MAX_VIEW_PATCH 项, key 不重复, node 是 null 或带同一 key 的合法节点; 返回全部错误。 */
export function checkViewPatch(p: unknown): string[] {
  if (!Array.isArray(p) || !p.length || p.length > MAX_VIEW_PATCH) return [`patch 是 1 到 ${MAX_VIEW_PATCH} 项`];
  const seen = new Set<string>();
  return p.flatMap((x, i) => {
    const at = `patch[${i}]`;
    if (!isObj(x) || !viewKeyOk(x.key)) return [`${at}: 要有 key`];
    if (seen.has(x.key)) return [`${at}: key "${x.key}" 重复`];
    seen.add(x.key);
    if (x.node === null) return [];
    if (!isObj(x.node) || x.node.key !== x.key) return [`${at}: node 要带同一个 key "${x.key}" (删除写 null)`];
    return checkPluginView({ v: VIEW_VERSION, nodes: [x.node] }, { partial: true }).map((e) => `${at}.${e}`);
  });
}

function swap(v: unknown, by: Map<string, ViewNode | null>, hit: Set<string>): unknown {
  if (Array.isArray(v)) {
    let changed = false;
    const out: unknown[] = [];
    for (const x of v) {
      if (isObj(x) && typeof x.t === "string" && typeof x.key === "string" && by.has(x.key)) {
        hit.add(x.key);
        const n = by.get(x.key);
        if (n) out.push(n);
        changed = true;
        continue;
      }
      const y = swap(x, by, hit);
      changed ||= y !== x;
      out.push(y);
    }
    return changed ? out : v;
  }
  if (!isObj(v)) return v;
  let out: O | null = null;
  for (const [k, x] of Object.entries(v)) {
    // 动作的乐观补丁是 "换上去的样子", 不跟着换
    if (typeof x !== "object" || x === null || k === VIEW_OPTIMISTIC) continue;
    const y = swap(x, by, hit);
    if (y !== x) (out ??= { ...v })[k] = y;
  }
  return out ?? v;
}

/** 把 patch 按 key 原地换进界面 (null 删除), 没碰到的子树保持原对象; 有一个 key 找不到就回 null (宿主退回重取)。 */
export function applyViewPatch(view: PluginView, patch: readonly ViewPatch[]): PluginView | null {
  const by = new Map(patch.map((p) => [p.key, p.node]));
  const hit = new Set<string>();
  const nodes = swap(view.nodes, by, hit) as ViewNode[];
  return hit.size === by.size ? { ...view, nodes } : null;
}
