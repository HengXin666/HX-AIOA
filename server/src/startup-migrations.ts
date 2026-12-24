import { adoptSettingsAvatar, type Acct } from "./accounts/legacy-avatar";
import { GRP_IDS_DONE_KEY, migrateGroupIds } from "./chat-ids-migrate";
import type { Core } from "./core";
import { READ_DONE_KEY } from "./feed-signals";
import { markDone, type Migration } from "./migrations";
import { NOTIFY_DONE_KEY, PROJECTS_DONE_KEY } from "./projects/constants";
import { migrateProjects } from "./projects/migrate";

const AVATAR_DONE_KEY = "avatar_v1";

type Tx = <T>(fn: () => T) => T;
type Users = { dir: { users(): { id: string; role: string }[] } };

/** Hub 启动的一次性迁移, 按顺序; 新的一段加在末尾, 标记一经上线不改名。 */
export function MIGRATIONS(core: Core, sql: SqlStorage, tx: Tx, acct: () => Acct & Users): Migration[] {
  return [
    { keys: [GRP_IDS_DONE_KEY], run: () => migrateGroupIds(core, sql, tx) },
    { keys: [NOTIFY_DONE_KEY, PROJECTS_DONE_KEY], run: () => migrateProjects(core, sql, tx, () => acct().dir.users()) },
    { keys: [READ_DONE_KEY], run: () => core.chats.signals.grantRead(core) },
    { keys: [AVATAR_DONE_KEY], run: async () => (await adoptSettingsAvatar(acct(), () => core.config.settings())) && markDone(sql, AVATAR_DONE_KEY) },
  ];
}
