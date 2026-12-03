// 项目 → 域 → 群 (#259): 全员共用的一棵树, 星标每人另存一份
import { DM_PREFIX } from "./chat-ext";
import {
  DEFAULT_PROJECT_ID,
  DEFAULT_PROJECT_NAME,
  DM_PROJECT,
  DOMAIN_PREFIX,
  DOMAINS_MAX,
  MAX_ID_LENGTH,
  PROJECT_AT_MAX,
  PROJECT_ID_MAX,
  PROJECT_NAME_MAX,
  PROJECT_PREFIX,
  PROJECT_STARS_MAX,
  PROJECTS_MAX,
} from "./constants";

export type ProjectId = `j:${string}`;
export type DomainId = `d:${string}`;
export type ProjectNode = ProjectId | DomainId;
export type Project = { id: ProjectId; name: string };
// 父指针, 域可嵌套, 顺着父链一定走到一个项目
export type Domain = { id: DomainId; name: string; parent: ProjectNode };
export type ProjectTree = {
  v: 1;
  projects: Project[];
  domains: Domain[];
  // 群 channel -> 所在项目或域, 私聊不在这里
  at: Record<string, ProjectNode>;
  order?: Partial<Record<ProjectNode, (DomainId | string)[]>>;
};
export type ProjectStars = (ProjectNode | string)[];

const TREE_KEYS = ["v", "projects", "domains", "at", "order"];
const ID_BODY = `[A-Za-z0-9_-]{1,${PROJECT_ID_MAX}}`;
const PROJECT_RE = new RegExp(`^${PROJECT_PREFIX}${ID_BODY}$`);
const DOMAIN_RE = new RegExp(`^${DOMAIN_PREFIX}${ID_BODY}$`);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const isProjectId = (v: unknown): v is ProjectId => typeof v === "string" && PROJECT_RE.test(v);
export const isDomainId = (v: unknown): v is DomainId => typeof v === "string" && DOMAIN_RE.test(v);
const isNode = (v: unknown): v is ProjectNode => isProjectId(v) || isDomainId(v);
const channelOk = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_ID_LENGTH;
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

function cleanName(v: unknown): string | null {
  const n = typeof v === "string" ? v.trim() : "";
  return n && n.length <= PROJECT_NAME_MAX ? n : null;
}

// 顺着父链走到第一个不是已知域的节点; 成环返回 null
function topOf(parentOf: (id: DomainId) => ProjectNode | undefined, id: ProjectNode): ProjectNode | null {
  const seen = new Set<ProjectNode>();
  let cur = id;
  for (let p = isDomainId(cur) ? parentOf(cur) : undefined; p !== undefined; p = isDomainId(cur) ? parentOf(cur) : undefined) {
    if (seen.has(cur)) return null;
    seen.add(cur);
    cur = p;
  }
  return cur;
}

/** 校验共享的 projects 树; 形状不对或域成环返回错误, 断父的域挂回所属项目顶层 (项目不明则丢), 指向不存在节点的群丢掉 */
export function parseProjectTree(raw: unknown): ProjectTree | string {
  if (!isObj(raw)) return "必须是 { v, projects, domains, at } 对象";
  const extra = Object.keys(raw).filter((k) => !TREE_KEYS.includes(k));
  if (extra.length) return `不认识的键: ${extra.join(", ")}`;
  if (raw.v !== 1) return "v 必须是 1";
  const { projects = [], domains = [], at = {}, order = {} } = raw;
  if (!Array.isArray(projects) || !Array.isArray(domains) || !isObj(at) || !isObj(order)) return "projects / domains 必须是数组, at / order 必须是对象";
  const atList = Object.entries(at);
  const orderList = Object.entries(order);
  if (projects.length > PROJECTS_MAX) return `项目最多 ${PROJECTS_MAX} 个`;
  if (domains.length > DOMAINS_MAX) return `域最多 ${DOMAINS_MAX} 个`;
  if (atList.length > PROJECT_AT_MAX) return `群最多 ${PROJECT_AT_MAX} 个`;
  if (orderList.length > PROJECTS_MAX + DOMAINS_MAX) return "order 的键太多";

  const ps = new Map<ProjectId, Project>();
  for (const p of projects) {
    if (!isObj(p) || !isProjectId(p.id)) return "项目 id 必须是 j:<字母数字>";
    if (p.id === DM_PROJECT) return "私聊项目是内置的, 不能存";
    if (ps.has(p.id)) return `项目重复: ${p.id}`;
    const name = cleanName(p.name);
    if (!name) return `名字必须是 1 到 ${PROJECT_NAME_MAX} 字`;
    ps.set(p.id, { id: p.id, name });
  }
  const ds = new Map<DomainId, Domain>();
  for (const d of domains) {
    if (!isObj(d) || !isDomainId(d.id)) return "域 id 必须是 d:<字母数字>";
    if (ds.has(d.id)) return `域重复: ${d.id}`;
    if (!isNode(d.parent) || d.parent === DM_PROJECT) return `域的 parent 必须是项目或域: ${d.id}`;
    const name = cleanName(d.name);
    if (!name) return `名字必须是 1 到 ${PROJECT_NAME_MAX} 字`;
    ds.set(d.id, { id: d.id, name, parent: d.parent });
  }
  for (const [ch, place] of atList) {
    if (ch.startsWith(DM_PREFIX)) return `私聊不能放进项目: ${ch.slice(0, 40)}`;
    if (place === DM_PROJECT) return `群不能放进私聊项目: ${ch.slice(0, 40)}`;
    if (!channelOk(ch) || !isNode(place)) return `at 的值必须是项目或域: ${ch.slice(0, 40)}`;
  }
  for (const [k, list] of orderList) {
    const ok = isNode(k) && Array.isArray(list) && list.length <= DOMAINS_MAX + PROJECT_AT_MAX && list.every(channelOk);
    if (!ok) return "order 必须是 { 项目或域: [域或群] }";
  }

  const exists = (n: ProjectNode) => (isProjectId(n) ? ps.has(n) : ds.has(n));
  const parentOf = (id: DomainId) => ds.get(id)?.parent;
  for (const id of ds.keys()) if (topOf(parentOf, id) === null) return `域成环: ${id}`;
  // order 里列着它的那一级是唯一还能说明它属于哪个项目的线索
  const homeOf = (id: DomainId): ProjectId | undefined => {
    for (const [k, list] of orderList) {
      const top = topOf(parentOf, k as ProjectNode);
      if ((list as string[]).includes(id) && isProjectId(top) && ps.has(top)) return top;
    }
    return undefined;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const d of ds.values()) {
      if (exists(d.parent)) continue;
      const home = homeOf(d.id);
      if (home) d.parent = home;
      else ds.delete(d.id);
      changed = true;
    }
  }

  const cleanAt: Record<string, ProjectNode> = Object.fromEntries(atList.filter((e): e is [string, ProjectNode] => exists(e[1] as ProjectNode)));
  const cleanOrder: NonNullable<ProjectTree["order"]> = Object.fromEntries(
    orderList.flatMap(([k, list]) => {
      const node = k as ProjectNode;
      if (!exists(node)) return [];
      const kids = [...new Set(list as string[])].filter((x) => (isDomainId(x) ? ds.get(x)?.parent === node : has(cleanAt, x) && cleanAt[x] === node));
      return kids.length ? [[node, kids]] : [];
    }),
  );
  const tree: ProjectTree = { v: 1, projects: [...ps.values()], domains: [...ds.values()], at: cleanAt };
  return Object.keys(cleanOrder).length ? { ...tree, order: cleanOrder } : tree;
}

/** 每人的星标: 项目, 域, 群 id 的有序列表 */
export function parseProjectStars(raw: unknown): ProjectStars | string {
  if (!Array.isArray(raw) || !raw.every(channelOk)) return "星标必须是项目, 域或群 id 的数组";
  if (raw.length > PROJECT_STARS_MAX) return `星标最多 ${PROJECT_STARS_MAX} 个`;
  return [...new Set(raw)];
}

/** 节点所属的项目; 私聊项目返回自己, 不在树里返回 null */
export function projectOf(tree: ProjectTree, node: ProjectNode): ProjectId | null {
  if (node === DM_PROJECT) return DM_PROJECT;
  const parents = new Map(tree.domains.map((d) => [d.id, d.parent]));
  const top = topOf((id) => parents.get(id), node);
  return isProjectId(top) && tree.projects.some((p) => p.id === top) ? top : null;
}

/** 直接挂在 parent 下的域与群: 先按 order, 没列到的按域在前, 群在后的存储顺序补上 */
export function childrenOf(tree: ProjectTree, parent: ProjectNode): (DomainId | string)[] {
  const kids = [...tree.domains.filter((d) => d.parent === parent).map((d) => d.id), ...Object.keys(tree.at).filter((ch) => tree.at[ch] === parent)];
  const set = new Set<string>(kids);
  const listed = (tree.order?.[parent] ?? []).filter((k) => set.has(k));
  return [...new Set([...listed, ...kids])];
}

/** 群在哪: 私聊固定在私聊项目, 没放的返回 null (未归类) */
export function placeOf(tree: ProjectTree, channel: string): ProjectNode | null {
  if (channel.startsWith(DM_PREFIX)) return DM_PROJECT;
  return has(tree.at, channel) ? (tree.at[channel] ?? null) : null;
}

/** 老的个人 chatFolders 迁成一个默认项目: 不建域, 所有群按出现顺序平铺在项目下, 重复的取第一次 */
export function migrateChatFolders(folders: unknown): ProjectTree {
  const groups = new Set<string>();
  for (const f of Array.isArray(folders) ? folders : []) {
    if (!isObj(f) || !Array.isArray(f.groups)) continue;
    for (const g of f.groups) if (channelOk(g) && !g.startsWith(DM_PREFIX) && groups.size < PROJECT_AT_MAX) groups.add(g);
  }
  const list = [...groups];
  const tree: ProjectTree = {
    v: 1,
    projects: [{ id: DEFAULT_PROJECT_ID, name: DEFAULT_PROJECT_NAME }],
    domains: [],
    at: Object.fromEntries(list.map((g) => [g, DEFAULT_PROJECT_ID])),
  };
  return list.length ? { ...tree, order: { [DEFAULT_PROJECT_ID]: list } } : tree;
}
