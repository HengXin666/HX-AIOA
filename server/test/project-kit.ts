import type { Principal, Route } from "../src/core";
import { ApiFail } from "../src/http";
import { CHAT_ROUTES } from "../src/api-chats";
import { CHAT_META_ROUTES } from "../src/api-chat-meta";
import { PROJECTS_ROUTES } from "../src/projects/routes";
import { ROOM_ROUTES } from "../src/api-rooms";
import { API_V1 } from "@hx-aioa/protocol";
import { call, chatCore, memberWho, ownerWho } from "./chat-core";

// 项目接口测试的公共夹具: 工作区 team (u_wa 管理员, u_in u_in2 成员), u_out 只在新手村
export const TEAM = "w:team";
const ROUTES: Route[] = [...PROJECTS_ROUTES, ...CHAT_META_ROUTES, ...CHAT_ROUTES, ...ROOM_ROUTES];
const USERS = ["u_wa", "u_in", "u_in2", "u_out", "u_pa"];

export type Res = { status: number; body: Record<string, unknown> };

export function projectCore() {
  const t = chatCore(USERS);
  t.projects.ensureWorkspace({ id: TEAM, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(TEAM, "u_wa", "admin");
  t.projects.joinWorkspace(TEAM, "u_in", "member");
  t.projects.joinWorkspace(TEAM, "u_in2", "member");
  for (const u of USERS) t.projects.joinNovice(u);
  const who = (uid: string): Principal => (uid === "owner" ? ownerWho : memberWho(uid));
  const req = async (uid: string, method: string, path: string, body?: unknown): Promise<Res> => {
    try {
      return await call(t.core, ROUTES, who(uid), method, API_V1 + path, body);
    } catch (e) {
      if (e instanceof ApiFail) return { status: e.status, body: { error: e.message } };
      throw e;
    }
  };
  // 建项目并返回 id; 失败时抛出状态码
  const project = async (uid: string, body: Record<string, unknown>): Promise<string> => {
    const r = await req(uid, "POST", "/projects", { workspace: TEAM, name: "p", ...body });
    if (r.status !== 200) throw new Error(`建项目 ${r.status}`);
    return (r.body.project as { id: string }).id;
  };
  const visible = async (uid: string) => ((await req(uid, "GET", "/projects")).body.projects as { id: string; status: string }[]).map((p) => p.id);
  return { ...t, req, project, visible };
}
