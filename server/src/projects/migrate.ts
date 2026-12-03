import { NOVICE_WORKSPACE_ID } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { MY_PROJECT_ID, MY_PROJECT_NAME, PROJECTS_DONE_KEY, ROLE_ADMIN, ROLE_MEMBER, SETTING_CHAT_FOLDERS } from "./constants";
import { NOVICE } from "./store";


// 旧 chatFolders: [{ name, groups }]; 只取群 id, 按出现顺序去重
function folderGroups(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const all = raw.flatMap((f) => (f && typeof f === "object" && Array.isArray((f as { groups?: unknown }).groups) ? (f as { groups: unknown[] }).groups : []));
  return [...new Set(all.filter((g): g is string => typeof g === "string" && g.length > 0))];
}

type Account = { id: string; role: string };

/** 项目模型迁移 (#259): 建新手村, 全部账号加入 (母号为管理员), 建邀请制 "我的项目" 收旧域里的群, 删 chatFolders。没有母号 (子号 DO, 还没初始化) 时不做。 */
export async function migrateProjects(core: Pick<Core, "projects" | "config">, sql: SqlStorage, tx: <T>(fn: () => T) => T, accounts: () => Account[], now = Date.now()): Promise<boolean> {
  if (sql.exec("SELECT 1 FROM ev_meta WHERE k = ?", PROJECTS_DONE_KEY).toArray().length) return false;
  const d = { projects: core.projects, config: core.config };
  const users = accounts();
  const owner = users.find((u) => u.role === "owner");
  if (!owner) return false;
  const groups = folderGroups((await d.config.settings())[SETTING_CHAT_FOLDERS]);
  const placed = tx(() => {
    d.projects.ensureWorkspace(NOVICE, now);
    for (const u of users) d.projects.joinWorkspace(NOVICE_WORKSPACE_ID, u.id, u.id === owner.id ? ROLE_ADMIN : ROLE_MEMBER, now);
    d.projects.ensureProject({ id: MY_PROJECT_ID, workspace: NOVICE_WORKSPACE_ID, name: MY_PROJECT_NAME, access: "invite", status: "active", createdBy: owner.id, created: now, ord: 0 });
    d.projects.joinProject(MY_PROJECT_ID, owner.id, ROLE_ADMIN, now);
    return groups.filter((g, i) => d.projects.place(g, MY_PROJECT_ID, i)).length;
  });
  if ((await d.config.settings())[SETTING_CHAT_FOLDERS] !== undefined) await d.config.patchSettings({ [SETTING_CHAT_FOLDERS]: null });
  sql.exec("INSERT INTO ev_meta (k, v) VALUES (?, ?) ON CONFLICT DO NOTHING", PROJECTS_DONE_KEY, now);
  if (placed) console.log("项目迁移: 我的项目收了", placed, "个群");
  return true;
}
