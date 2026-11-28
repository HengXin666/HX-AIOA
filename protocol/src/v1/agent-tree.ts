// Agent GUI 左栏的文件夹树 (#126): 每台主机一个账号设置键 agTree:<主机>, 跟账号走多端同步
// 节点 id: 会话 s:<sid>, 项目 (按工作目录自动成组) p:<cwd>, 自建文件夹 f:<随机>
// names: 自建文件夹的名字 (有名字才算存在) 与项目的别名; at: 节点挂在哪 (null 是顶层) 与同级顺序; pins: 置顶的文件夹 / 项目
export const SETTING_AG_TREE_PREFIX = "agTree:";
export const AG_NODE_SESSION = "s:";
export const AG_NODE_PROJECT = "p:";
export const AG_NODE_FOLDER = "f:";
export const AG_TREE_MAX_NODES = 1000;
export const AG_TREE_NAME_MAX = 60;
export const AG_TREE_ID_MAX = 512;
export type AgTreePlace = [parent: string | null, order: number];
export type AgTree = { names: Record<string, string>; at: Record<string, AgTreePlace>; pins: string[] };
export const emptyAgTree = (): AgTree => ({ names: {}, at: {}, pins: [] });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nodeOk = (v: unknown): v is string => typeof v === "string" && v.length > 2 && v.length <= AG_TREE_ID_MAX && /^[spf]:/.test(v);
// 能装别的节点的: 文件夹与项目
export const isAgBranch = (id: string): boolean => id.startsWith(AG_NODE_FOLDER) || id.startsWith(AG_NODE_PROJECT);

/** 校验设置里的 agTree:<主机>; 形状不对返回错误, 指向不存在的文件夹或成环的挂到顶层 */
export function parseAgTree(v: unknown): AgTree | string {
  if (!isObj(v)) return "必须是 { names, at, pins } 对象";
  const extra = Object.keys(v).filter((k) => k !== "names" && k !== "at" && k !== "pins");
  if (extra.length) return `不认识的键: ${extra.join(", ")}`;
  const names = v.names ?? {};
  const at = v.at ?? {};
  const pins = v.pins ?? [];
  if (!isObj(names) || !isObj(at) || !Array.isArray(pins)) return "names / at 必须是对象, pins 必须是数组";
  const nameList = Object.entries(names);
  const atList = Object.entries(at);
  if (nameList.length + atList.length + pins.length > AG_TREE_MAX_NODES) return `节点最多 ${AG_TREE_MAX_NODES} 个`;
  for (const [k, n] of nameList) {
    if (!nodeOk(k) || !isAgBranch(k)) return `names 的键必须是 f: 或 p: 节点: ${k.slice(0, 40)}`;
    if (typeof n !== "string" || !n.trim() || n.length > AG_TREE_NAME_MAX) return `名字必须是 1 到 ${AG_TREE_NAME_MAX} 字`;
  }
  for (const [k, p] of atList) {
    const ok = Array.isArray(p) && p.length === 2 && (p[0] === null || (nodeOk(p[0]) && isAgBranch(p[0]))) && typeof p[1] === "number" && Number.isFinite(p[1]);
    if (!nodeOk(k) || !ok) return `at 的值必须是 [父节点或 null, 顺序]: ${k.slice(0, 40)}`;
  }
  if (!pins.every((p) => nodeOk(p) && isAgBranch(p))) return "pins 只能放 f: 或 p: 节点";
  const cleanNames = Object.fromEntries(nameList.map(([k, n]) => [k, (n as string).trim()]));
  const place = Object.fromEntries(atList) as Record<string, AgTreePlace>;
  for (const [k, [parent, o]] of Object.entries(place)) {
    const gone = parent !== null && parent.startsWith(AG_NODE_FOLDER) && !(parent in cleanNames);
    if (gone || parent === k || cyclic(place, k)) place[k] = [null, o];
  }
  return { names: cleanNames, at: place, pins: [...new Set(pins as string[])] };
}

/** id 沿父链往上会不会回到自己 */
export function cyclic(at: Record<string, AgTreePlace>, id: string): boolean {
  const seen = new Set<string>([id]);
  for (let p = at[id]?.[0] ?? null; p !== null; p = at[p]?.[0] ?? null) {
    if (seen.has(p)) return true;
    seen.add(p);
  }
  return false;
}
