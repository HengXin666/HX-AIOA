import { NOVICE_WORKSPACE_ID, type ChatMeta } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { MY_PROJECT_ID, MY_PROJECT_NAME, NOTIFY_DONE_KEY, PROJECTS_DONE_KEY, ROLE_ADMIN, ROLE_MEMBER, SETTING_CHAT_FOLDERS } from "./constants";
import { markDone } from "../migrations";
import { homeOrphans } from "./home";
import { NOVICE } from "./store";
import { placeChanged } from "./schema";
import { dropSnaps } from "../schema";

// 旧 chatFolders: [{ name, groups }]; 只取群 id, 按出现顺序去重
function folderGroups(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const all = raw.flatMap((f) => (f && typeof f === "object" && Array.isArray((f as { groups?: unknown }).groups) ? (f as { groups: unknown[] }).groups : []));
  return [...new Set(all.filter((g): g is string => typeof g === "string" && g.length > 0))];
}

type Account = { id: string; role: string };
type PrefRow = { grp: string; uid: string; prefs: string };
// notify_v1 之前母号群资料里存的免打扰
type LegacyMeta = ChatMeta & { muted?: boolean };
const PREF_TABLES = [
  { select: "SELECT grp, member AS uid, prefs FROM room_member WHERE prefs LIKE '%\"muted\"%'", update: "UPDATE room_member SET prefs = ? WHERE grp = ? AND member = ?" },
  { select: "SELECT grp, uid, prefs FROM chat_pref WHERE prefs LIKE '%\"muted\"%'", update: "UPDATE chat_pref SET prefs = ? WHERE grp = ? AND uid = ?" },
];
const done = (sql: SqlStorage, key: string) => sql.exec("SELECT 1 FROM ev_meta WHERE k = ?", key).toArray().length > 0;

/** 旧免打扰迁进 notify_pref (#259): 子号的在成员行与 chat_pref 的 prefs 里, 母号的在群资料里; 开着的记 mute, 字段都删掉。 */
export function migrateMuted(chats: Core["chats"], sql: SqlStorage, tx: <T>(fn: () => T) => T, owner: string, now = Date.now()): number {
  if (done(sql, NOTIFY_DONE_KEY)) return 0;
  const mute = (uid: string, grp: string) => sql.exec("INSERT INTO notify_pref (uid, target, mode) VALUES (?, ?, 'mute') ON CONFLICT DO NOTHING", uid, grp).rowsWritten;
  const n = tx(() => {
    let moved = 0;
    for (const t of PREF_TABLES) {
      for (const r of sql.exec<PrefRow>(t.select).toArray()) {
        const { muted, ...rest } = JSON.parse(r.prefs) as { muted?: boolean };
        if (muted === true) moved += mute(r.uid, r.grp);
        sql.exec(t.update, JSON.stringify(rest), r.grp, r.uid);
        dropSnaps(sql); // 绕过 RoomStore 改了成员 prefs, 成员整份快照作废 (#2010)
      }
    }
    for (const { muted, ...meta } of (chats.chats() as LegacyMeta[]).filter((m) => m.muted !== undefined)) {
      if (muted === true) moved += mute(owner, meta.channel);
      chats.replaceChat(meta);
    }
    markDone(sql, NOTIFY_DONE_KEY, now);
    return moved;
  });
  placeChanged(sql);
  if (n) console.log("提醒迁移: 免打扰迁入", n, "条");
  return n;
}

// 迁移读完旧域后删掉设置里的 chatFolders
async function dropFolders(config: Core["config"]): Promise<void> {
  if (SETTING_CHAT_FOLDERS in (await config.settings())) await config.patchSettings({ [SETTING_CHAT_FOLDERS]: null });
}

/** 项目模型迁移 (#259): 建新手村, 全部账号加入 (母号为管理员), 建邀请制 "我的项目" 收旧域里的群, 再删掉旧域设置。没有母号 (子号 DO, 还没初始化) 时不做。 */
export async function migrateProjects(core: Pick<Core, "projects" | "config" | "chats">, sql: SqlStorage, tx: <T>(fn: () => T) => T, accounts: () => Account[], now = Date.now()): Promise<boolean> {
  // 每次唤醒都会跑到这里 (#1000): 迁移都做完时不读账号表, 不扫群资料回填 (回填交给每日清理 cron), 只剩两次标记查询
  if (done(sql, NOTIFY_DONE_KEY) && done(sql, PROJECTS_DONE_KEY)) {
    await dropFolders(core.config);
    return false;
  }
  const users = accounts();
  const owner = users.find((u) => u.role === "owner");
  if (!owner) return false;
  migrateMuted(core.chats, sql, tx, owner.id, now);
  if (done(sql, PROJECTS_DONE_KEY)) {
    await dropFolders(core.config);
    homeOrphans(core);
    return false;
  }
  const d = { projects: core.projects, config: core.config };
  const groups = folderGroups((await d.config.settings())[SETTING_CHAT_FOLDERS]);
  const placed = tx(() => {
    d.projects.ensureWorkspace(NOVICE, now);
    for (const u of users) d.projects.joinWorkspace(NOVICE_WORKSPACE_ID, u.id, u.id === owner.id ? ROLE_ADMIN : ROLE_MEMBER, now);
    d.projects.ensureProject({ id: MY_PROJECT_ID, workspace: NOVICE_WORKSPACE_ID, name: MY_PROJECT_NAME, access: "invite", status: "active", createdBy: owner.id, created: now, ord: 0 });
    d.projects.joinProject(MY_PROJECT_ID, owner.id, ROLE_ADMIN, now);
    return groups.filter((g, i) => d.projects.place(g, MY_PROJECT_ID, i)).length;
  });
  markDone(sql, PROJECTS_DONE_KEY, now);
  if (placed) console.log("项目迁移: 我的项目收了", placed, "个群");
  await dropFolders(core.config);
  homeOrphans(core);
  return true;
}
