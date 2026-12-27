import { SNAP_TABLE, ensureColumns, snapDrop } from "../schema";
// 项目模型的主库表 (#259); RoomStore 合并成员时也要用, 两边建表都走这里
const TABLES = [
  "CREATE TABLE IF NOT EXISTS workspace (id TEXT PRIMARY KEY, name TEXT NOT NULL, create_project TEXT NOT NULL, builtin INTEGER NOT NULL, created INTEGER NOT NULL, ord INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS workspace_member (workspace TEXT NOT NULL, member TEXT NOT NULL, role TEXT NOT NULL, joined INTEGER NOT NULL, PRIMARY KEY (workspace, member)) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS workspace_member_by_user ON workspace_member (member)",
  "CREATE TABLE IF NOT EXISTS project (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, name TEXT NOT NULL, access TEXT NOT NULL, status TEXT NOT NULL, created_by TEXT NOT NULL, created INTEGER NOT NULL, ord INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS project_by_workspace ON project (workspace)",
  "CREATE TABLE IF NOT EXISTS project_member (project TEXT NOT NULL, member TEXT NOT NULL, role TEXT NOT NULL, joined INTEGER NOT NULL, PRIMARY KEY (project, member)) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS project_member_by_user ON project_member (member)",
  "CREATE TABLE IF NOT EXISTS project_invite (hash TEXT PRIMARY KEY, project TEXT NOT NULL, expires INTEGER NOT NULL, uses INTEGER NOT NULL, max INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS domain (id TEXT PRIMARY KEY, project TEXT NOT NULL, name TEXT NOT NULL, ord INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS chat_place (channel TEXT PRIMARY KEY, project TEXT NOT NULL, domain TEXT, ord INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS chat_place_by_project ON chat_place (project)",
  // 只经项目进群的人的置顶与免打扰; 不进 room_member, 免得变成直接成员
  "CREATE TABLE IF NOT EXISTS chat_pref (grp TEXT NOT NULL, uid TEXT NOT NULL, prefs TEXT NOT NULL, PRIMARY KEY (grp, uid)) WITHOUT ROWID",
  SNAP_TABLE,
  "CREATE TABLE IF NOT EXISTS notify_pref (uid TEXT NOT NULL, target TEXT NOT NULL, mode TEXT NOT NULL, PRIMARY KEY (uid, target)) WITHOUT ROWID",
];

// 后加的列, 老库补上: 工作区图标 (#399), 项目图标 (#411), 域头像 (#457), 项目继承的 Git 仓库 (#845, JSON)
const ADDED_COLUMNS = [
  ["workspace", [["icon", "TEXT"]]],
  ["project", [["icon", "TEXT"], ["repo", "TEXT"]]],
  ["domain", [["icon", "TEXT"]]],
] as const;

// 群成员与群位置的写入版本 (#1281): room_member, chat_pref, chat_place, project_member 结构变了就 +1, RoomStore 与 PlaceStore 的内存副本按它作废
export const PLACE_SNAP = "chat_place";
export const MEMBER_SNAP = "room_member"; // 合并后的群成员整份快照 (#2010), 同样跟结构写作废
const gens = new WeakMap<SqlStorage, number>();
export const placeGen = (sql: SqlStorage): number => gens.get(sql) ?? 0;
export function placeChanged(sql: SqlStorage): void {
  gens.set(sql, placeGen(sql) + 1);
  snapDrop(sql, PLACE_SNAP); // 群位置整份快照 (#1995) 跟着作废, 下次整表读重算
  snapDrop(sql, MEMBER_SNAP);
}

export function projectTables(sql: SqlStorage): void {
  for (const q of TABLES) sql.exec(q);
  for (const [table, cols] of ADDED_COLUMNS) ensureColumns(sql, table, cols);
}
