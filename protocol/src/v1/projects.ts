import { MENTION_ALL, DM_PREFIX } from "./chat-ext";
import type { Priority } from "./constants";
import type { RepoRef } from "./repo";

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
// 个人 settings 键: "所有消息都提醒"
export const NOTIFY_ALL_SETTING = "notifyAll";
export const STAR_KINDS = ["project", "domain", "chat"] as const;
export type StarKind = (typeof STAR_KINDS)[number];
export const CREATE_OPTIONS = ["direct", "approval", "no"] as const;
export type CreateOption = (typeof CREATE_OPTIONS)[number];

// icon (工作区 #399, 项目 #411, 域 #457): 与空间图标同格式 (home-tabs.ts isIconRef), 只有用户设了才写; 没设时两端画同一个中性图形 (ui-kit.ts PLACE_GLYPH), 不配图
export type Workspace = { id: string; name: string; createProject: CreateProjectMode; builtin: boolean; ord: number; icon?: string };
export type Project = {
  id: string;
  workspace: string;
  name: string;
  access: ProjectAccess;
  status: ProjectStatus;
  createdBy: string;
  created: number;
  ord: number;
  icon?: string;
  // 项目层映射的 hxoa 工作区的 GitHub 仓库 (#845): 服务端经切点 repo.inherit 算出落库, 只读
  repoInherit?: RepoRef;
};
// 域不能嵌套, 只挂在项目下
export type Domain = { id: string; project: string; name: string; ord: number; icon?: string };
// 一个群只在一处; 没有位置 = 未归类
export type ChatPlace = { channel: string; project: string; domain?: string; ord: number };

// projects 帧与 GET /projects 同形: 按收帧人计算, 权限布尔都由服务端算
export type StarRef = { k: StarKind; id: string };
export type WorkspaceView = Pick<Workspace, "id" | "name" | "builtin" | "ord" | "icon"> & {
  member: boolean;
  manage: boolean;
  create: CreateOption;
  // 只在 manage 时给
  createProject?: CreateProjectMode;
};
// notify 没设不写 (跟上一级); 显式 default 会盖住 notifyAll
export type DomainView = Omit<Domain, "project"> & { notify?: NotifyMode };
// title/avatar 只在我未加入时给
export type PlaceView = Omit<ChatPlace, "project"> & { title?: string; avatar?: string };
export type ProjectView = Project & {
  builtin?: "dm";
  // 没有 role = 未加入
  role?: ProjectRole;
  manage: boolean;
  domains: DomainView[];
  chats: PlaceView[];
};
export type ProjectsView = { workspaces: WorkspaceView[]; projects: ProjectView[]; stars: StarRef[] };
// 连接, 重连与 resync 推整份; 之后按项目增量, 项目内任何变化整条重发, 失去可见性 = remove
export type ProjectsFullFrame = { t: "projects"; full: ProjectsView; upsert?: never; remove?: never; stars?: never };
export type ProjectsDeltaFrame = {
  t: "projects";
  full?: never;
  upsert?: { workspaces?: WorkspaceView[]; projects?: ProjectView[] };
  remove?: { workspaces?: string[]; projects?: string[] };
  stars?: StarRef[];
};
export type ProjectsFrame = ProjectsFullFrame | ProjectsDeltaFrame;

// 星标是个人的, 每人 KV projectStars:<userId>
export type ProjectStars = StarRef[];
export const emptyProjectStars = (): ProjectStars => [];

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

const CREATE_TABLE: Record<CreateProjectMode, Record<WorkspaceRole, CreateOption>> = {
  anyone: { admin: "direct", member: "direct" },
  approval: { admin: "direct", member: "approval" },
  admin: { admin: "direct", member: "no" },
  none: { admin: "no", member: "no" },
};
const STATUS_BY_OPTION: Record<CreateOption, ProjectStatus | null> = { direct: "active", approval: "pending", no: null };

/** 我点 "新建项目" 会怎样; 新手村谁都不行, 系统管理员按工作区管理员算, 不在工作区不行。 */
export function createOption(ws: Pick<Workspace, "createProject"> & { id?: string }, role: WorkspaceRole | undefined, sys = false): CreateOption {
  if (ws.id === NOVICE_WORKSPACE_ID) return "no";
  const r: WorkspaceRole | undefined = sys ? "admin" : role;
  return r ? CREATE_TABLE[ws.createProject][r] : "no";
}

/** 能建时返回新项目的状态, 不能建返回 null; 与 createOption 同一张表。 */
export function canCreateProject(ws: Pick<Workspace, "createProject"> & { id?: string }, role: WorkspaceRole | undefined, sys = false): ProjectStatus | null {
  return STATUS_BY_OPTION[createOption(ws, role, sys)];
}

/** 能管理项目: 系统管理员, 本工作区管理员, 项目管理员; 不必是成员。 */
export function canManageProject(v: Viewer): boolean {
  return v.sys === true || v.ws === "admin" || v.role === "admin";
}

// 消息: by 人发的账号 id, src 来源 id (Agent 为其 sourceId), domain 为群所在的域
export type NotifyMsg = { channel: string; domain?: string; by?: string; src?: string; mentions?: readonly string[] };
// 我: agents 为我创建的 Agent 的来源 id
export type NotifyMe = { uid: string; agents: ReadonlySet<string> };
// 偏好: modes 直接是 notify_pref 的 target → mode, all 为个人设置 "所有消息都提醒"
export type NotifyPrefs = { all?: boolean; modes: Readonly<Record<string, NotifyMode>> };

// PUT /me/notify: target 为群 channel 或 d:<域 id>; mode 为 null 时删掉, 跟上一级
export type NotifyPut = { target: string; mode: NotifyMode | null };

export function parseNotifyPut(raw: unknown): NotifyPut | string {
  if (typeof raw !== "object" || raw === null) return "请求体必须是对象";
  const { target, mode } = raw as Record<string, unknown>;
  if (typeof target !== "string" || !target || target === DOMAIN_TARGET_PREFIX) return "target 必须是群或 d:<域 id>";
  if (mode !== null && !(NOTIFY_MODES as readonly unknown[]).includes(mode)) return "mode 只能是 mute, all, default 或 null";
  return { target, mode: mode as NotifyMode | null };
}

/** 生效的模式: 群 > 域 > 全局; 显式写了 default 也会盖住上一级, 没设才跟上一级。 */
export function effectiveNotify(chat: NotifyMode | undefined, domain: NotifyMode | undefined, all: boolean): NotifyMode {
  return chat ?? domain ?? (all ? "all" : "default");
}

export function notifyModeOf(msg: Pick<NotifyMsg, "channel" | "domain">, prefs: NotifyPrefs): NotifyMode {
  const dom = msg.domain ? prefs.modes[domainTarget(msg.domain)] : undefined;
  return effectiveNotify(prefs.modes[msg.channel], dom, prefs.all === true);
}

// 引用由输入框自动带上被引用人的 @ (可删), 所以只看 mentions
const mentionsMe = (msg: NotifyMsg, uid: string) => (msg.mentions ?? []).some((m) => m === uid || m === MENTION_ALL);
const isDm = (msg: NotifyMsg) => msg.channel.startsWith(DM_PREFIX);

const PUSH_BY_MODE: Record<NotifyMode, (msg: NotifyMsg, me: NotifyMe) => boolean> = {
  all: () => true,
  default: (msg, me) => isDm(msg) || mentionsMe(msg, me.uid) || (msg.src !== undefined && me.agents.has(msg.src)),
  mute: () => false,
};

/** 要不要推给我; 自己发的不推, 单聊没免打扰时每条都推, 免打扰时 (含单聊) 什么都不推, @ 我与 @全体也不推。 */
export function notifyOf(msg: NotifyMsg, me: NotifyMe, prefs: NotifyPrefs): boolean {
  if (msg.by === me.uid) return false;
  return PUSH_BY_MODE[notifyModeOf(msg, prefs)](msg, me);
}

// 推送源 (告警, 数据, 邮件) 在群里的消息: 不会 @ 人, need_me 就是它的 @ 我, remind 为定时提醒 (data.remind)
export type PushNotifyMsg = Pick<NotifyMsg, "channel" | "domain"> & { priority?: Priority; remind?: boolean };

const PUSH_SOURCE_BY_MODE: Record<NotifyMode, (msg: PushNotifyMsg) => boolean> = {
  all: () => true,
  default: (msg) => msg.priority === "need_me" || msg.remind === true,
  mute: (msg) => msg.remind === true,
};

/** 推送源的消息要不要推给我: 同 notifyOf 按群 > 域 > 全局的模式查表。 */
export function pushNotifies(msg: PushNotifyMsg, prefs: NotifyPrefs): boolean {
  return PUSH_SOURCE_BY_MODE[notifyModeOf(msg, prefs)](msg);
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

const isStarKind = (k: unknown): k is StarKind => (STAR_KINDS as readonly unknown[]).includes(k);

/** 校验星标; 形状不对返回错误, 按 k+id 去重。 */
export function parseProjectStars(v: unknown): ProjectStars | string {
  if (!Array.isArray(v)) return "必须是 { k, id } 数组";
  const seen = new Set<string>();
  const out: ProjectStars = [];
  for (const x of v as unknown[]) {
    const o = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>;
    if (!isStarKind(o.k)) return `k 必须是 ${STAR_KINDS.join(" / ")}`;
    if (typeof o.id !== "string" || o.id.length === 0) return "id 必须是非空字符串";
    const key = `${o.k}\n${o.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ k: o.k, id: o.id });
  }
  if (out.length > MAX_PROJECT_STARS) return `星标最多 ${MAX_PROJECT_STARS} 个`;
  return out;
}
