import {
  DM_PROJECT_ID,
  parseProjectStars,
  projectOfChat,
  type PlaceView,
  type ProjectsFrame,
  type ProjectsView,
  type ProjectView,
  type StarRef,
  type WorkspaceView,
} from "@hx-aioa/protocol";
import { PROJECTS_FRAME, UNSORTED_PROJECT } from "./projects-const";

// 项目模型 (#259) 的纯逻辑: 解析帧, 收帧, 派生; 不碰网络与浏览器, 自测 projects.check.ts

export const EMPTY_PROJECTS: ProjectsView = { workspaces: [], projects: [], stars: [] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const idOf = (v: unknown): string => (isObj(v) && typeof v.id === "string" ? v.id : "");
const hasId = (v: unknown): v is { id: string } => idOf(v).length > 0;
const isWorkspace = (v: unknown): v is WorkspaceView => hasId(v) && typeof (v as Record<string, unknown>).name === "string";
const isPlace = (v: unknown): v is PlaceView => isObj(v) && typeof v.channel === "string";
const isProject = (v: unknown): v is ProjectView => {
  if (!hasId(v)) return false;
  const o = v as Record<string, unknown>;
  return typeof o.workspace === "string" && typeof o.name === "string" && Array.isArray(o.domains) && Array.isArray(o.chats);
};
const list = <T>(v: unknown, ok: (x: unknown) => x is T): T[] | undefined => (Array.isArray(v) ? v.filter(ok) : undefined);
const ids = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);
export const parseStars = (v: unknown): StarRef[] | undefined => {
  const r = v === undefined ? undefined : parseProjectStars(v);
  return typeof r === "string" ? undefined : r;
};
const project = (p: ProjectView): ProjectView => ({ ...p, domains: p.domains.filter(hasId), chats: p.chats.filter(isPlace) });

/** 整份视图 (帧的 full 与 GET /projects): 形状不对返回 null, 坏的条目丢掉。 */
export function parseProjectsView(raw: unknown): ProjectsView | null {
  if (!isObj(raw)) return null;
  const workspaces = list(raw.workspaces, isWorkspace);
  const projects = list(raw.projects, isProject);
  if (!workspaces || !projects) return null;
  return { workspaces, projects: projects.map(project), stars: parseStars(raw.stars) ?? [] };
}

/** projects 帧: 不是这个帧或形状不对返回 null。 */
export function parseProjectsFrame(f: { t: string } & Record<string, unknown>): ProjectsFrame | null {
  if (f.t !== PROJECTS_FRAME) return null;
  if (f.full !== undefined) {
    const full = parseProjectsView(f.full);
    return full ? { t: PROJECTS_FRAME, full } : null;
  }
  const up = isObj(f.upsert) ? f.upsert : {};
  const rm = isObj(f.remove) ? f.remove : {};
  const s = parseStars(f.stars);
  return {
    t: PROJECTS_FRAME,
    upsert: { workspaces: list(up.workspaces, isWorkspace), projects: list(up.projects, isProject)?.map(project) },
    remove: { workspaces: ids(rm.workspaces), projects: ids(rm.projects) },
    ...(s ? { stars: s } : {}),
  };
}

// 按 id 整条替换 (原位置不变), 新的排在后面, remove 里的删掉
function mergeById<T extends { id: string }>(base: readonly T[], up: readonly T[] = [], rm: readonly string[] = []): T[] {
  const gone = new Set(rm);
  const next = new Map(up.map((x) => [x.id, x]));
  const out = base.filter((x) => !gone.has(x.id)).map((x) => next.get(x.id) ?? x);
  const have = new Set(out.map((x) => x.id));
  return [...out, ...up.filter((x) => !have.has(x.id) && !gone.has(x.id))];
}

/** 收一帧: full 整份替换, upsert 按 id 整条替换, remove 删掉, stars 整份替换。 */
export function applyProjects(view: ProjectsView, f: ProjectsFrame): ProjectsView {
  if (f.full) return f.full;
  return {
    workspaces: mergeById(view.workspaces, f.upsert?.workspaces, f.remove?.workspaces),
    projects: mergeById(view.projects, f.upsert?.projects, f.remove?.projects),
    stars: f.stars ?? view.stars,
  };
}

export type ChatPlaceRef = { project: string; domain?: string };
const placeMemo = new WeakMap<ProjectsView, ReadonlyMap<string, ChatPlaceRef>>();

/** 群 → 所在项目与域; 同一份视图只算一次。 */
export function placeIndex(view: ProjectsView): ReadonlyMap<string, ChatPlaceRef> {
  let m = placeMemo.get(view);
  if (!m) {
    const out = new Map<string, ChatPlaceRef>();
    for (const p of view.projects) for (const c of p.chats) out.set(c.channel, c.domain ? { project: p.id, domain: c.domain } : { project: p.id });
    placeMemo.set(view, out);
    m = out;
  }
  return m;
}

/** 群归哪个项目节点: dm: 归私聊, 不在任何项目里归未归类 (UNSORTED_PROJECT)。 */
export const projectKeyOf = (view: ProjectsView, channel: string): string => projectOfChat(channel, placeIndex(view).get(channel)) ?? UNSORTED_PROJECT;
export const domainOfChat = (view: ProjectsView, channel: string): string | undefined => placeIndex(view).get(channel)?.domain;
export const findProject = (view: ProjectsView, id: string): ProjectView | undefined => view.projects.find((p) => p.id === id);

/** 我是不是项目里的人 (收提醒与未读): 私聊与未归类总是, 别的要有 role。 */
export function joinedProject(view: ProjectsView, key: string): boolean {
  if (key === DM_PROJECT_ID || key === UNSORTED_PROJECT) return true;
  return findProject(view, key)?.role !== undefined;
}

/** 本机记的项目还在就用它, 没了退回私聊。 */
export const resolveCurrent = (view: ProjectsView, wanted: string | null): string =>
  wanted && (wanted === UNSORTED_PROJECT || findProject(view, wanted)) ? wanted : DM_PROJECT_ID;

const byOrd = <T extends { ord: number; name: string }>(a: T, b: T) => a.ord - b.ord || a.name.localeCompare(b.name);
export type WorkspaceNode = { workspace: WorkspaceView; projects: ProjectView[] };

/** 切换器的两层: 工作区 → 项目, 都按 ord 排; 内置私聊项目不在这里 (它没有工作区)。 */
export function workspaceTree(view: ProjectsView): WorkspaceNode[] {
  return [...view.workspaces].sort(byOrd).map((workspace) => ({ workspace, projects: view.projects.filter((p) => p.workspace === workspace.id && !p.builtin).sort(byOrd) }));
}

export const starredProjects = (view: ProjectsView): ReadonlySet<string> => new Set(view.stars.filter((s) => s.k === "project").map((s) => s.id));

export type ProjectBadge = { unread: number; alerts: number };
export const NO_BADGE: ProjectBadge = { unread: 0, alerts: 0 };

/** 每个项目节点的角标: 只数我加入了的; 每个群的数由调用方按提醒规则给。 */
export function projectBadges<C extends { channel: string }>(view: ProjectsView, chats: readonly C[], count: (c: C) => ProjectBadge): ReadonlyMap<string, ProjectBadge> {
  const out = new Map<string, ProjectBadge>();
  for (const c of chats) {
    const key = projectKeyOf(view, c.channel);
    if (!joinedProject(view, key)) continue;
    const b = count(c);
    if (!b.unread && !b.alerts) continue;
    const had = out.get(key) ?? NO_BADGE;
    out.set(key, { unread: had.unread + b.unread, alerts: had.alerts + b.alerts });
  }
  return out;
}
