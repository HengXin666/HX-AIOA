import { NOVICE_WORKSPACE_ID, PATH_AVATAR, PATH_CHATS, PATH_INVITES, PATH_USERS, type InviteInfo, type ProjectView, type ProjectsView, type WorkspaceView } from "@hx-aioa/protocol";
import { MOCK_CHATS, MOCK_ME, MOCK_NOW, MOCK_PROJECTS, MOCK_USERS } from "../../core/projects-mock";
import { PATH_PROJECTS, PATH_WORKSPACES } from "../../core/projects-const";
import { mockApi, mockAvatar, type MockRoute } from "../dev/harness";
import type { Member } from "./admin-model";

// ?mock=admin 的假服务端 (只被 admin.harness.tsx 引, 生产包里没有): 主人账号, 照 #259 例子; 写操作改内存里的视图并原样返回
const DESIGN: WorkspaceView = { id: "w:design", name: "设计部", builtin: false, ord: 2, member: true, manage: false, create: "approval" };
const novice = { ...MOCK_PROJECTS.workspaces[0]!, manage: true, createProject: "none" as const };
const product = MOCK_PROJECTS.projects.find((p) => p.id === "j:product")!;
// 别人发起的待审批项目: 我不是成员 (没有 role), 作为工作区管理员能审批
const notJoined = ({ role: _role, ...p }: ProjectView): ProjectView => p;
const ops: ProjectView = { ...notJoined(MOCK_PROJECTS.projects.find((p) => p.id === "j:ops")!), createdBy: "u_xy", access: "workspace", manage: true };
const draft: ProjectView = { ...ops, id: "j:brand", name: "品牌升级", createdBy: "u_wl", access: "public", ord: 4 };

export const ADMIN_VIEW: ProjectsView = {
  ...MOCK_PROJECTS,
  workspaces: [novice, MOCK_PROJECTS.workspaces[1]!, DESIGN],
  projects: [...MOCK_PROJECTS.projects.map((p) => (p.id === ops.id ? ops : p)), draft],
};

const m = (member: string, role: Member["role"], joined: number): Member => ({ member, role, joined });
const members = new Map<string, Member[]>([
  [product.id, [m(MOCK_ME, "admin", 1), m("u_lw", "admin", 2), m("u_xm", "member", 3), m("u_xh", "member", 4), m("u_aj", "member", 5)]],
  ["w:hxoa", [m(MOCK_ME, "admin", 1), m("u_lw", "admin", 2), m("u_xm", "member", 3), m("u_xh", "member", 4), m("u_xy", "member", 5), m("u_aj", "member", 6), m("u_wl", "member", 7)]],
  [NOVICE_WORKSPACE_ID, MOCK_USERS.map((u, i) => m(u.id, u.role === "owner" ? "admin" : "member", i))],
]);
const INVITES: InviteInfo[] = [
  { id: "inv1", role: "member", groups: [], workspaces: ["w:hxoa"], expires: MOCK_NOW + 7 * 86_400_000, needsApproval: false, created: MOCK_NOW, createdBy: MOCK_ME },
  { id: "inv2", role: "member", groups: [], expires: MOCK_NOW + 3 * 86_400_000, needsApproval: true, created: MOCK_NOW, createdBy: MOCK_ME },
];

const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const seg = (path: string, base: string) => path.slice(base.length + 1).split("/").map(decodeURIComponent);
const bodyOf = (init?: RequestInit): Record<string, unknown> => (init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {});

function onMembers(key: string, rest: string[], init?: RequestInit): { members: Member[] } {
  const list = members.get(key) ?? [];
  const b = bodyOf(init);
  const method = init?.method ?? "GET";
  const uid = rest[0] ?? String(b.user ?? "");
  const role = b.role === "admin" ? "admin" : "member";
  if (method === "DELETE") members.set(key, list.filter((x) => x.member !== uid));
  else if (method !== "GET") members.set(key, [...list.filter((x) => x.member !== uid), m(uid, role, Date.now())]);
  return { members: members.get(key) ?? [] };
}

function onProject(view: ProjectsView, id: string, rest: string[], init?: RequestInit): unknown {
  const p = view.projects.find((x) => x.id === id);
  if (!p) return Response.json({ error: "项目不存在" }, { status: 404 });
  if (rest[0] === "members") return onMembers(id, rest.slice(1), init);
  const b = bodyOf(init);
  if (rest[0] === "domains") return { project: rest[1] ? { ...p, domains: p.domains.filter((d) => d.id !== rest[1] || init?.method !== "DELETE") } : { ...p, domains: [...p.domains, { id: `d_${Date.now()}`, name: String(b.name), ord: p.domains.length }] } };
  if (rest[0] === "invites") return { code: "hxp_8Kq2mZ7rTx", project: id, expires: MOCK_NOW + 3 * 86_400_000, maxUses: 20 };
  if (rest[0] === "join") return { project: { ...p, role: "member" } };
  if (rest[0] === "approve") return init?.method === "DELETE" ? { ok: true } : { project: { ...p, status: "active" } };
  if (init?.method === "DELETE") return { ok: true };
  return { project: { ...p, ...b } };
}

/** 项目, 工作区, 账号, 邀请与头像的假接口: 读接口给 ADMIN_VIEW, 写接口按请求改一份返回 (本地收进项目状态); 别的路径给 undefined。 */
export const adminRoute: MockRoute = (path, init) => {
  const view = ADMIN_VIEW;
  if (path === PATH_PROJECTS && init?.method === "POST") {
    const b = bodyOf(init);
    const ws = view.workspaces.find((w) => w.id === b.workspace);
    return { project: { ...draft, id: `j:${Date.now()}`, name: String(b.name), workspace: String(b.workspace), createdBy: MOCK_ME, status: ws?.create === "approval" ? "pending" : "active", role: "admin", manage: true } };
  }
  if (path === PATH_PROJECTS) return view;
  if (path.startsWith(`${PATH_PROJECTS}/`)) {
    const [id = "", ...rest] = seg(path, PATH_PROJECTS);
    return onProject(view, id, rest, init);
  }
  if (path.startsWith(`${PATH_WORKSPACES}/`)) {
    const [id = "", ...rest] = seg(path, PATH_WORKSPACES);
    if (rest[0] === "members") return onMembers(id, rest.slice(1), init);
    return { workspace: view.workspaces.find((w) => w.id === id) };
  }
  if (path.endsWith("/place")) return { place: null };
  if (path === PATH_USERS) return { users: MOCK_USERS };
  if (path === PATH_CHATS) return { chats: MOCK_CHATS };
  if (path === PATH_INVITES && init?.method === "POST") return { ...INVITES[0], id: "inv3", code: "hxi_mock" };
  if (path === PATH_INVITES) return { invites: INVITES };
  if (path.startsWith(AVATAR_BASE)) {
    const id = decodeURIComponent(path.slice(AVATAR_BASE.length));
    return mockAvatar(id);
  }
  return undefined;
};

/** 装上假服务端 (主人账号)。 */
export function installAdminMock(): void {
  mockApi(MOCK_USERS[0]!, adminRoute);
}
