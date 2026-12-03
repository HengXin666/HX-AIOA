import {
  DM_PROJECT_ID,
  NOVICE_WORKSPACE_ID,
  NOVICE_WORKSPACE_NAME,
  canSee,
  checkPlace,
  projectOfChat,
  selfOwnerOf,
  type Project,
  type ProjectRole,
  type Workspace,
} from "@hx-aioa/protocol";
import { ROLE_ADMIN, ROLE_MEMBER } from "./constants";
import { projectTables } from "./schema";

type PlaceRole = ProjectRole;

type WorkspaceRow = { id: string; name: string; create_project: string; builtin: number; created: number; ord: number };
type ProjectRow = { id: string; workspace: string; name: string; access: string; status: string; created_by: string; created: number; ord: number };

export const NOVICE: Workspace = { id: NOVICE_WORKSPACE_ID, name: NOVICE_WORKSPACE_NAME, createProject: "none", builtin: true, ord: 0 };

const roleOf = (r: { role: string } | undefined): PlaceRole | undefined => (r ? (r.role === ROLE_ADMIN ? ROLE_ADMIN : ROLE_MEMBER) : undefined);

// 工作区, 项目, 成员与群位置 (#259); 群成员的合并在 RoomStore
export class ProjectStore {
  constructor(
    private readonly sql: SqlStorage,
    private readonly owner: () => string,
  ) {
    projectTables(sql);
  }

  workspace(id: string): Workspace | null {
    const r = this.sql.exec<WorkspaceRow>("SELECT * FROM workspace WHERE id = ?", id).toArray()[0];
    return r ? { id: r.id, name: r.name, createProject: r.create_project as Workspace["createProject"], builtin: !!r.builtin, ord: r.ord } : null;
  }

  project(id: string): Project | null {
    const r = this.sql.exec<ProjectRow>("SELECT * FROM project WHERE id = ?", id).toArray()[0];
    if (!r) return null;
    return { id: r.id, workspace: r.workspace, name: r.name, access: r.access as Project["access"], status: r.status as Project["status"], createdBy: r.created_by, created: r.created, ord: r.ord };
  }

  ensureWorkspace(w: Workspace, now = Date.now()): void {
    this.sql.exec("INSERT INTO workspace (id, name, create_project, builtin, created, ord) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", w.id, w.name, w.createProject, w.builtin ? 1 : 0, now, w.ord);
  }

  ensureProject(p: Project): void {
    this.sql.exec(
      "INSERT INTO project (id, workspace, name, access, status, created_by, created, ord) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
      p.id, p.workspace, p.name, p.access, p.status, p.createdBy, p.created, p.ord,
    );
  }

  // 已在时只会升成管理员, 不会降级
  joinWorkspace(ws: string, uid: string, role: PlaceRole, now = Date.now()): void {
    this.sql.exec(
      "INSERT INTO workspace_member (workspace, member, role, joined) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role WHERE excluded.role = ?",
      ws, uid, role, now, ROLE_ADMIN,
    );
  }

  workspaceRole(ws: string, uid: string): PlaceRole | undefined {
    return roleOf(this.sql.exec<{ role: string }>("SELECT role FROM workspace_member WHERE workspace = ? AND member = ?", ws, uid).toArray()[0]);
  }

  joinProject(project: string, uid: string, role: PlaceRole, now = Date.now()): void {
    this.sql.exec(
      "INSERT INTO project_member (project, member, role, joined) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role WHERE excluded.role = ?",
      project, uid, role, now, ROLE_ADMIN,
    );
  }

  leaveProject(project: string, uid: string): boolean {
    return this.sql.exec("DELETE FROM project_member WHERE project = ? AND member = ?", project, uid).rowsWritten > 0;
  }

  projectRole(project: string, uid: string): PlaceRole | undefined {
    return roleOf(this.sql.exec<{ role: string }>("SELECT role FROM project_member WHERE project = ? AND member = ?", project, uid).toArray()[0]);
  }

  /** 群放进项目 (不带域); 单聊与账号自己的通知群不收, 已有位置的不动。 */
  place(channel: string, project: string, ord: number): boolean {
    if (selfOwnerOf(channel) || checkPlace({ channel, project }, () => undefined)) return false;
    return this.sql.exec("INSERT INTO chat_place (channel, project, domain, ord) VALUES (?, ?, NULL, ?) ON CONFLICT DO NOTHING", channel, project, ord).rowsWritten > 0;
  }

  /** 群所在项目: 单聊归私聊项目, 没有位置的是未归类 (null)。 */
  projectOf(channel: string): string | null {
    const place = this.sql.exec<{ project: string }>("SELECT project FROM chat_place WHERE channel = ?", channel).toArray()[0];
    return projectOfChat(channel, place);
  }

  canSee(uid: string, projectId: string): boolean {
    if (projectId === DM_PROJECT_ID) return true;
    const p = this.project(projectId);
    if (!p) return false;
    return canSee(p, { uid, sys: uid === this.owner(), ws: this.workspaceRole(p.workspace, uid), role: this.projectRole(p.id, uid) });
  }

  /** 发言即加入: 群在我看得到的项目里而我还不是项目成员时, 先插成普通成员; 返回是否加入。 */
  joinOnSend(channel: string, uid: string, now = Date.now()): boolean {
    const project = this.projectOf(channel);
    if (!project || project === DM_PROJECT_ID || this.projectRole(project, uid)) return false;
    if (!this.canSee(uid, project)) return false;
    this.joinProject(project, uid, ROLE_MEMBER, now);
    return true;
  }

  /** 新账号进新手村; 母号是管理员。 */
  joinNovice(uid: string, now = Date.now()): void {
    this.ensureWorkspace(NOVICE, now);
    this.joinWorkspace(NOVICE_WORKSPACE_ID, uid, uid === this.owner() ? ROLE_ADMIN : ROLE_MEMBER, now);
  }

  // 删号时退出所有工作区与项目
  forget(uid: string): void {
    this.sql.exec("DELETE FROM project_member WHERE member = ?", uid);
    this.sql.exec("DELETE FROM workspace_member WHERE member = ?", uid);
  }
}
