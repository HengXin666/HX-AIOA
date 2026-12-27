import {
  DM_PROJECT_ID,
  DOMAIN_TARGET_PREFIX,
  NOVICE_WORKSPACE_ID,
  NOVICE_WORKSPACE_NAME,
  canSee,
  parseRepoRef,
  type NotifyMode,
  type Project,
  type ProjectRole,
  type RepoRef,
  type Viewer,
  type Workspace,
} from "@hx-aioa/protocol";
import { ROLE_ADMIN, ROLE_MEMBER } from "./constants";
import { PlaceStore } from "./places";
import { placeChanged, placeGen } from "./schema";
import { stable } from "../schema-ver";

type PlaceRole = ProjectRole;

export type Member = { member: string; role: PlaceRole; joined: number };
type WorkspaceRow = { id: string; name: string; create_project: string; builtin: number; created: number; ord: number; icon: string | null };
type ProjectRow = { id: string; workspace: string; name: string; access: string; status: string; created_by: string; created: number; ord: number; icon: string | null; repo?: string | null };

export const NOVICE: Workspace = { id: NOVICE_WORKSPACE_ID, name: NOVICE_WORKSPACE_NAME, createProject: "none", builtin: true, ord: 0 };

const roleOf = (r: { role: string } | undefined): PlaceRole | undefined => (r ? (r.role === ROLE_ADMIN ? ROLE_ADMIN : ROLE_MEMBER) : undefined);
const repoOf = (raw: string | null | undefined): { repoInherit?: RepoRef } => {
  const r = raw ? parseRepoRef(JSON.parse(raw)) : null;
  return r ? { repoInherit: r } : {};
};
const toWorkspace = (r: WorkspaceRow): Workspace => ({ id: r.id, name: r.name, createProject: r.create_project as Workspace["createProject"], builtin: !!r.builtin, ord: r.ord, ...(r.icon ? { icon: r.icon } : {}) });
const toProject = (r: ProjectRow): Project => ({ id: r.id, workspace: r.workspace, name: r.name, access: r.access as Project["access"], status: r.status as Project["status"], createdBy: r.created_by, created: r.created, ord: r.ord, ...(r.icon ? { icon: r.icon } : {}), ...repoOf(r.repo) });
const roleMap = (rows: { k: string; role: string }[]) => new Map(rows.map((r) => [r.k, roleOf(r)!]));
const SEP = "\u0001";

// 读权限判定 (ctx/access.ts) 每个请求反复问同几行 (#1510): 按键留在内存, 查过的才留, 没有也留; 与群位置同一写入版本 placeGen, 写了就整份作废
type Memo = { gen: number; workspace: Map<string, Workspace | null>; project: Map<string, Project | null>; inWs: Map<string, Project[]>; wsRole: Map<string, PlaceRole | undefined>; role: Map<string, PlaceRole | undefined> };
const copy = <T extends object>(v: T | null): T | null => (v ? { ...v } : null);

// 工作区, 项目与成员 (#259); 域, 群位置与项目邀请在 PlaceStore, 群成员的合并在 RoomStore
export class ProjectStore extends PlaceStore {
  constructor(
    sql: SqlStorage,
    private readonly owner: () => string,
  ) {
    super(sql);
  }

  private memo_: Memo | null = null;

  private memo(): Memo {
    const gen = placeGen(this.sql);
    if (this.memo_?.gen !== gen) this.memo_ = { gen, workspace: new Map(), project: new Map(), inWs: new Map(), wsRole: new Map(), role: new Map() };
    return this.memo_;
  }

  private once<K, V>(m: Map<K, V>, k: K, load: () => V): V {
    if (m.has(k)) return m.get(k) as V;
    const v = load();
    m.set(k, v);
    return v;
  }

  isSys(uid: string): boolean {
    return uid === this.owner();
  }

  workspace(id: string): Workspace | null {
    return copy(
      this.once(this.memo().workspace, id, () => {
        const r = this.sql.exec<WorkspaceRow>("SELECT * FROM workspace WHERE id = ?", id).toArray()[0];
        return r ? toWorkspace(r) : null;
      }),
    );
  }

  workspaces(): Workspace[] {
    return this.sql.exec<WorkspaceRow>("SELECT * FROM workspace ORDER BY ord, created").toArray().map(toWorkspace);
  }

  project(id: string): Project | null {
    return copy(
      this.once(this.memo().project, id, () => {
        const r = this.sql.exec<ProjectRow>("SELECT * FROM project WHERE id = ?", id).toArray()[0];
        return r ? toProject(r) : null;
      }),
    );
  }

  projects(workspace?: string): Project[] {
    if (workspace === undefined) return this.sql.exec<ProjectRow>("SELECT * FROM project ORDER BY ord, created").toArray().map(toProject);
    // 外接令牌工作区范围每次读都问 (ctx/access.ts candidates, #23965): 同 project() 按 placeGen 留在内存, 给拷贝
    return this.once(this.memo().inWs, workspace, () => this.sql.exec<ProjectRow>("SELECT * FROM project WHERE workspace = ? ORDER BY ord, created", workspace).toArray().map(toProject)).map((p) => ({ ...p }));
  }

  nextOrd(table: "workspace" | "project", where = "1", ...binds: unknown[]): number {
    return this.sql.exec<{ n: number | null }>(`SELECT MAX(ord) AS n FROM ${table} WHERE ${where}`, ...binds).one().n ?? -1;
  }

  // icon: undefined 不动, null 清掉
  patchWorkspace(id: string, p: Partial<Pick<Workspace, "name" | "createProject" | "ord">> & { icon?: string | null }): void {
    const cur = this.workspace(id);
    const icon = p.icon === undefined ? (cur?.icon ?? null) : p.icon;
    if (cur) this.wrote(this.sql.exec("UPDATE workspace SET name = ?, create_project = ?, ord = ?, icon = ? WHERE id = ?", p.name ?? cur.name, p.createProject ?? cur.createProject, p.ord ?? cur.ord, icon, id).rowsWritten);
  }

  deleteWorkspace(id: string): void {
    this.sql.exec("DELETE FROM workspace_member WHERE workspace = ?", id);
    this.sql.exec("DELETE FROM workspace WHERE id = ?", id);
    placeChanged(this.sql);
  }

  // icon: undefined 不动, null 清掉
  patchProject(id: string, p: Partial<Pick<Project, "name" | "access" | "status" | "ord">> & { icon?: string | null }): void {
    const cur = this.project(id);
    const icon = p.icon === undefined ? (cur?.icon ?? null) : p.icon;
    if (cur) this.wrote(this.sql.exec("UPDATE project SET name = ?, access = ?, status = ?, ord = ?, icon = ? WHERE id = ?", p.name ?? cur.name, p.access ?? cur.access, p.status ?? cur.status, p.ord ?? cur.ord, icon, id).rowsWritten);
  }

  /** 项目继承的 Git 仓库 (#845, 切点 repo.inherit 算出): null 清掉。 */
  setProjectRepo(id: string, repo: RepoRef | null): void {
    this.wrote(this.sql.exec("UPDATE project SET repo = ? WHERE id = ?", repo ? JSON.stringify(repo) : null, id).rowsWritten);
  }

  /** 删项目连同成员, 邀请, 域与其提醒; 群回到未归类, 返回这些群。 */
  deleteProject(id: string): string[] {
    const chats = this.dropPlaces(id);
    this.sql.exec("DELETE FROM project_member WHERE project = ?", id);
    this.sql.exec("DELETE FROM project WHERE id = ?", id);
    placeChanged(this.sql);
    return chats;
  }

  workspaceMembers(ws: string): Member[] {
    return this.sql.exec<Member>("SELECT member, role, joined FROM workspace_member WHERE workspace = ? ORDER BY joined, member", ws).toArray().map((r) => ({ ...r, role: roleOf(r)! }));
  }

  // 精确设成这个身份 (可降级); joinWorkspace 只会升级
  setWorkspaceMember(ws: string, uid: string, role: PlaceRole, now = Date.now()): void {
    this.wrote(this.sql.exec("INSERT INTO workspace_member (workspace, member, role, joined) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role", ws, uid, role, now).rowsWritten);
  }

  leaveWorkspace(ws: string, uid: string): boolean {
    return this.wrote(this.sql.exec("DELETE FROM workspace_member WHERE workspace = ? AND member = ?", ws, uid).rowsWritten);
  }

  /** 我在各工作区的身份。 */
  workspaceRoles(uid: string): Map<string, PlaceRole> {
    return roleMap(this.sql.exec<{ k: string; role: string }>("SELECT workspace AS k, role FROM workspace_member WHERE member = ?", uid).toArray());
  }

  projectMembers(project: string): Member[] {
    return this.sql.exec<Member>("SELECT member, role, joined FROM project_member WHERE project = ? ORDER BY joined, member", project).toArray().map((r) => ({ ...r, role: roleOf(r)! }));
  }

  setProjectMember(project: string, uid: string, role: PlaceRole, now = Date.now()): void {
    this.sql.exec("INSERT INTO project_member (project, member, role, joined) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role", project, uid, role, now);
    placeChanged(this.sql);
  }

  /** 我在各项目的身份。 */
  projectRoles(uid: string): Map<string, PlaceRole> {
    // 云 Agent 每条回调都要读 (#1623): 走稳定结果缓存, 本 DO 改成员就作废
    return roleMap(stable<{ k: string; role: string }>(this.sql, "project_member", "SELECT project AS k, role FROM project_member WHERE member = ?", uid));
  }

  /** 我对域设的提醒 (notify_pref 里 d: 开头的), 键为域 id。 */
  domainModes(uid: string): Map<string, NotifyMode> {
    const rows = this.sql.exec<{ target: string; mode: string }>("SELECT target, mode FROM notify_pref WHERE uid = ? AND target LIKE ?", uid, `${DOMAIN_TARGET_PREFIX}%`).toArray();
    return new Map(rows.map((r) => [r.target.slice(DOMAIN_TARGET_PREFIX.length), r.mode as NotifyMode]));
  }

  viewer(uid: string, p: Pick<Project, "id" | "workspace">): Viewer {
    return { uid, sys: this.isSys(uid), ws: this.workspaceRole(p.workspace, uid), role: this.projectRole(p.id, uid) };
  }

  ensureWorkspace(w: Workspace, now = Date.now()): void {
    this.wrote(this.sql.exec("INSERT INTO workspace (id, name, create_project, builtin, created, ord) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", w.id, w.name, w.createProject, w.builtin ? 1 : 0, now, w.ord).rowsWritten);
  }

  ensureProject(p: Project): void {
    this.wrote(
      this.sql.exec(
        "INSERT INTO project (id, workspace, name, access, status, created_by, created, ord) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
        p.id, p.workspace, p.name, p.access, p.status, p.createdBy, p.created, p.ord,
      ).rowsWritten,
    );
  }

  // 已在时只会升成管理员, 不会降级
  joinWorkspace(ws: string, uid: string, role: PlaceRole, now = Date.now()): void {
    this.wrote(
      this.sql.exec(
        "INSERT INTO workspace_member (workspace, member, role, joined) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role WHERE excluded.role = ?",
        ws, uid, role, now, ROLE_ADMIN,
      ).rowsWritten,
    );
  }

  workspaceRole(ws: string, uid: string): PlaceRole | undefined {
    return this.once(this.memo().wsRole, ws + SEP + uid, () => roleOf(this.sql.exec<{ role: string }>("SELECT role FROM workspace_member WHERE workspace = ? AND member = ?", ws, uid).toArray()[0]));
  }

  joinProject(project: string, uid: string, role: PlaceRole, now = Date.now()): void {
    this.sql.exec(
      "INSERT INTO project_member (project, member, role, joined) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role WHERE excluded.role = ?",
      project, uid, role, now, ROLE_ADMIN,
    );
    placeChanged(this.sql);
  }

  leaveProject(project: string, uid: string): boolean {
    const n = this.sql.exec("DELETE FROM project_member WHERE project = ? AND member = ?", project, uid).rowsWritten;
    if (n) placeChanged(this.sql);
    return n > 0;
  }

  projectRole(project: string, uid: string): PlaceRole | undefined {
    return this.once(this.memo().role, project + SEP + uid, () => roleOf(this.sql.exec<{ role: string }>("SELECT role FROM project_member WHERE project = ? AND member = ?", project, uid).toArray()[0]));
  }

  canSee(uid: string, projectId: string): boolean {
    if (projectId === DM_PROJECT_ID) return true;
    const p = this.project(projectId);
    return !!p && canSee(p, this.viewer(uid, p));
  }

  /** 群在我看得到的项目里: 不必是成员就能读 (发言即加入)。 */
  canSeeChat(uid: string, channel: string): boolean {
    const project = this.projectOf(channel);
    return !!project && project !== DM_PROJECT_ID && this.canSee(uid, project);
  }

  /** 发言即加入: 群在我看得到的项目里而我还不是项目成员时, 先插成普通成员; 返回是否加入。 */
  /** 发言会不会把他加进项目 (#1977): 只读, 已是成员 (几乎每条发言) 返回 null。 */
  joinsOnSend(channel: string, uid: string): string | null {
    const project = this.projectOf(channel);
    if (!project || project === DM_PROJECT_ID || this.projectRole(project, uid)) return null;
    return this.canSee(uid, project) ? project : null;
  }

  joinOnSend(channel: string, uid: string, now = Date.now()): boolean {
    const project = this.joinsOnSend(channel, uid);
    if (!project) return false;
    this.joinProject(project, uid, ROLE_MEMBER, now);
    return true;
  }

  /** 新账号进新手村; 母号是管理员。 */
  joinNovice(uid: string, now = Date.now()): void {
    this.ensureWorkspace(NOVICE, now);
    this.joinWorkspace(NOVICE_WORKSPACE_ID, uid, uid === this.owner() ? ROLE_ADMIN : ROLE_MEMBER, now);
  }

  // 删号时退出所有工作区与项目, 提醒设置一并删
  forget(uid: string): void {
    this.sql.exec("DELETE FROM project_member WHERE member = ?", uid);
    placeChanged(this.sql);
    this.sql.exec("DELETE FROM workspace_member WHERE member = ?", uid);
    placeChanged(this.sql);
    this.sql.exec("DELETE FROM notify_pref WHERE uid = ?", uid);
  }
}
