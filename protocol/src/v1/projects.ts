import { MENTION_ALL, DM_PREFIX } from "./chat-ext";

// 项目模型 (#259): 工作区 → 项目 → 域 → 群; 权限与提醒判定只在这里写一份, 服务端与两端共用
export const CREATE_PROJECT_MODES = ["anyone", "approval", "admin", "none"] as const;
export type CreateProjectMode = (typeof CREATE_PROJECT_MODES)[number];
export const WORKSPACE_ROLES = ["admin", "member"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];
export const PROJECT_ROLES = ["admin", "member"] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];
export const PROJECT_ACCESS = ["public", "workspace", "invite"] as const;
export type ProjectAccess = (typeof PROJECT_ACCESS)[number];
export const PROJECT_STATUSES = ["active", "pending"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const NOTIFY_MODES = ["mute", "all", "default"] as const;
export type NotifyMode = (typeof NOTIFY_MODES)[number];

// 内置: 新手村所有账号都在且不能新建项目; 私聊项目不存储, dm:* 自动归入
export const NOVICE_WORKSPACE_ID = "w:novice";
export const NOVICE_WORKSPACE_NAME = "新手村";
export const DM_PROJECT_ID = "j:dm";
export const DM_PROJECT_NAME = "私聊";
// notify_pref 的 target: 群为 channel, 域为 d:<域 id>
export const DOMAIN_TARGET_PREFIX = "d:";
export const domainTarget = (domain: string): string => `${DOMAIN_TARGET_PREFIX}${domain}`;
export const PROJECT_STARS_KEY_PREFIX = "projectStars:";
export const MAX_PROJECT_STARS = 200;

export type Workspace = { id: string; name: string; createProject: CreateProjectMode; builtin: boolean; ord: number };
export type Project = {
  id: string;
  workspace: string;
  name: string;
  access: ProjectAccess;
  status: ProjectStatus;
  createdBy: string;
  created: number;
  ord: number;
};
// 域不能嵌套, 只挂在项目下
export type Domain = { id: string; project: string; name: string; ord: number };
// 一个群只在一处; 没有位置 = 未归类
export type ChatPlace = { channel: string; project: string; domain?: string; ord: number };

// projects 帧: 按人计算, 全部工作区只给名字, 项目只给我看得到的
export type ProjectViewItem = Pick<Project, "id" | "workspace" | "name" | "access" | "status" | "ord"> & {
  joined: boolean;
  role?: ProjectRole;
  domains: Omit<Domain, "project">[];
  places: Omit<ChatPlace, "project">[];
};
export type ProjectView = { workspaces: Pick<Workspace, "id" | "name" | "ord">[]; projects: ProjectViewItem[] };
export type ProjectsFrame = { t: "projects"; view: ProjectView };

// 星标是个人的, 每人 KV projectStars:<userId>
export type ProjectStars = { projects: string[]; domains: string[]; chats: string[] };
export const emptyProjectStars = (): ProjectStars => ({ projects: [], domains: [], chats: [] });

// 看的人: sys 系统管理员, ws 在项目所在工作区的身份, role 项目身份; 不在就不给
export type Viewer = { uid: string; sys?: boolean; ws?: WorkspaceRole; role?: ProjectRole };

const SEE_BY_ACCESS: Record<ProjectAccess, (v: Viewer) => boolean> = {
  public: () => true,
  workspace: (v) => v.ws !== undefined,
  invite: () => false,
};

/** 看得到即可读可发; 待审批的只有发起人与管理员看得到。 */
export function canSee(project: Pick<Project, "access" | "status" | "createdBy">, v: Viewer): boolean {
  if (v.sys || v.ws === "admin") return true;
  if (project.status === "pending") return project.createdBy === v.uid;
  return v.role !== undefined || SEE_BY_ACCESS[project.access](v);
}

const CREATE_TABLE: Record<CreateProjectMode, Record<WorkspaceRole, ProjectStatus | null>> = {
  anyone: { admin: "active", member: "active" },
  approval: { admin: "active", member: "pending" },
  admin: { admin: "active", member: null },
  none: { admin: null, member: null },
};

/** 能建时返回新项目的状态, 不能建返回 null; 系统管理员按工作区管理员算, none 谁都不行。 */
export function canCreateProject(ws: Pick<Workspace, "createProject">, role: WorkspaceRole | undefined, sys = false): ProjectStatus | null {
  const r: WorkspaceRole | undefined = sys ? "admin" : role;
  return r ? CREATE_TABLE[ws.createProject][r] : null;
}

// 消息: by 人发的账号 id, src 来源 id (Agent 为其 sourceId), domain 为群所在的域
export type NotifyMsg = { channel: string; domain?: string; by?: string; src?: string; mentions?: readonly string[] };
// 我: agents 为我创建的 Agent 的来源 id
export type NotifyMe = { uid: string; agents: ReadonlySet<string> };
// 偏好: modes 直接是 notify_pref 的 target → mode, all 为个人设置 "所有消息都提醒"
export type NotifyPrefs = { all?: boolean; modes: Readonly<Record<string, NotifyMode>> };

/** 生效的模式: 群 > 域 > 全局; 显式写了 default 也会盖住上一级。 */
export function notifyModeOf(msg: Pick<NotifyMsg, "channel" | "domain">, prefs: NotifyPrefs): NotifyMode {
  const own = prefs.modes[msg.channel];
  if (own) return own;
  const dom = msg.domain ? prefs.modes[domainTarget(msg.domain)] : undefined;
  return dom ?? (prefs.all ? "all" : "default");
}

// 引用由输入框自动带上被引用人的 @ (可删), 所以只看 mentions
const mentionsMe = (msg: NotifyMsg, uid: string, allCounts: boolean) =>
  (msg.mentions ?? []).some((m) => m === uid || (allCounts && m === MENTION_ALL));

const PUSH_BY_MODE: Record<NotifyMode, (msg: NotifyMsg, me: NotifyMe) => boolean> = {
  all: () => true,
  default: (msg, me) => mentionsMe(msg, me.uid, true) || (msg.src !== undefined && me.agents.has(msg.src)),
  mute: (msg, me) => mentionsMe(msg, me.uid, false),
};

/** 要不要推给我; 自己发的不推, 免打扰时只有单独 @ 我才推。 */
export function notifyOf(msg: NotifyMsg, me: NotifyMe, prefs: NotifyPrefs): boolean {
  if (msg.by === me.uid) return false;
  return PUSH_BY_MODE[notifyModeOf(msg, prefs)](msg, me);
}

/** 群在哪个项目: 单聊归私聊项目, 没位置为 null (未归类)。 */
export function projectOfChat(channel: string, place?: Pick<ChatPlace, "project">): string | null {
  return channel.startsWith(DM_PREFIX) ? DM_PROJECT_ID : (place?.project ?? null);
}

/** 域必须属于该项目; 不合法返回错误。 */
export function checkDomain(domain: Pick<Domain, "project"> | undefined, project: string): string | null {
  if (!domain) return "域不存在";
  return domain.project === project ? null : "域不属于这个项目";
}

/** 放置一个群: 单聊不能放, 内置私聊项目不能放, 域要属于该项目。 */
export function checkPlace(place: Pick<ChatPlace, "channel" | "project" | "domain">, domainOf: (id: string) => Pick<Domain, "project"> | undefined): string | null {
  if (place.channel.startsWith(DM_PREFIX)) return "单聊不能放进项目";
  if (place.project === DM_PROJECT_ID) return "私聊项目不能放群";
  return place.domain === undefined ? null : checkDomain(domainOf(place.domain), place.project);
}

/** 一批位置: 每个群只在一处, 每条都按 checkPlace 校验。 */
export function checkPlaces(places: readonly ChatPlace[], domainOf: (id: string) => Pick<Domain, "project"> | undefined): string | null {
  const seen = new Set<string>();
  for (const p of places) {
    if (seen.has(p.channel)) return `群只能在一处: ${p.channel.slice(0, 40)}`;
    seen.add(p.channel);
    const err = checkPlace(p, domainOf);
    if (err) return err;
  }
  return null;
}

const isIdList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string" && x.length > 0);

/** 校验星标; 形状不对返回错误, 去重。 */
export function parseProjectStars(v: unknown): ProjectStars | string {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "必须是 { projects, domains, chats } 对象";
  const o = v as Record<string, unknown>;
  const out = emptyProjectStars();
  for (const k of ["projects", "domains", "chats"] as const) {
    const list = o[k] ?? [];
    if (!isIdList(list)) return `${k} 必须是字符串数组`;
    out[k] = [...new Set(list)];
  }
  if (out.projects.length + out.domains.length + out.chats.length > MAX_PROJECT_STARS) return `星标最多 ${MAX_PROJECT_STARS} 个`;
  return out;
}
