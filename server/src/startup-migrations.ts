import { adoptSettingsAvatar, type Acct } from "./accounts/adopt-avatar";
import { GRP_IDS_DONE_KEY, migrateGroupIds } from "./chat-ids-migrate";
import type { Core } from "./core";
import { READ_DONE_KEY } from "./feed-signals";
import { markDone, type Migration } from "./migrations";
import { NOTIFY_DONE_KEY, PROJECTS_DONE_KEY } from "./projects/constants";
import { migrateProjects } from "./projects/migrate";
import { dropStatTriggers, migrateStatV2 } from "./topic/store";
import { packStat } from "./topic/sum";

const AVATAR_DONE_KEY = "avatar_v1";
// 议题汇总改由入库写 (#1435), 旧库上的 ev 触发器删一次
const TOPIC_STAT_DONE_KEY = "topic_stat_js_v1";
// 议题汇总补被 @ 的外接令牌与改对 first (#1450), 列表不再读时核 ev
const TOPIC_STAT_V2_DONE_KEY = "topic_stat_v2";
// 议题汇总打包成每议题一行 topic_sum (#1761), 多行的 topic_stat 打包后删掉
const TOPIC_SUM_DONE_KEY = "topic_sum_v1";

type Tx = <T>(fn: () => T) => T;
type Users = { dir: { users(): { id: string; role: string }[] } };

/** Hub 启动的一次性迁移, 按顺序; 新的一段加在末尾, 标记一经上线不改名。 */
export function MIGRATIONS(core: Core, sql: SqlStorage, tx: Tx, acct: () => Acct & Users): Migration[] {
  return [
    { keys: [GRP_IDS_DONE_KEY], run: () => migrateGroupIds(core, sql, tx) },
    { keys: [NOTIFY_DONE_KEY, PROJECTS_DONE_KEY], run: () => migrateProjects(core, sql, tx, () => acct().dir.users()) },
    { keys: [READ_DONE_KEY], run: () => core.chats.signals.grantRead(core) },
    { keys: [AVATAR_DONE_KEY], run: async () => (await adoptSettingsAvatar(acct(), () => core.config.settings())) && markDone(sql, AVATAR_DONE_KEY) },
    { keys: [TOPIC_STAT_DONE_KEY], run: () => tx(() => (dropStatTriggers(sql), markDone(sql, TOPIC_STAT_DONE_KEY))) },
    { keys: [TOPIC_STAT_V2_DONE_KEY], run: () => tx(() => (migrateStatV2(sql), markDone(sql, TOPIC_STAT_V2_DONE_KEY))) },
    { keys: [TOPIC_SUM_DONE_KEY], run: () => tx(() => (packStat(sql), markDone(sql, TOPIC_SUM_DONE_KEY))) },
  ];
}
