import { adoptSettingsAvatar, type Acct } from "./accounts/adopt-avatar";
import { TrustedIps } from "./accounts/trusted";
import { GRP_IDS_DONE_KEY, migrateGroupIds } from "./chat-ids-migrate";
import type { Core } from "./core";
import { dispatchFailSchema } from "./ctx/dispatch-fail";
import { READ_DONE_KEY } from "./feed-signals";
import { dropSeenLegacy } from "./hxoa/seen-store";
import { mailSvc } from "./mail/api";
import { markDone, type Migration } from "./migrations";
import { NOTIFY_DONE_KEY, PROJECTS_DONE_KEY } from "./projects/constants";
import { migrateProjects } from "./projects/migrate";
import { hasTable } from "./schema";
import { dropStatTriggers, migrateStatV2, topicSchema } from "./topic/store";
import { hubWorkflowLeft } from "./workflow/migrate";

const AVATAR_DONE_KEY = "avatar_v1";
// 议题汇总改由入库写 (#1435), 旧库上的 ev 触发器删一次
const TOPIC_STAT_DONE_KEY = "topic_stat_js_v1";
// 议题汇总补被 @ 的外接令牌与改对 first (#1450), 列表不再读时核 ev
const TOPIC_STAT_V2_DONE_KEY = "topic_stat_v2";
// 旧邮件表: 搬进 D1 后删 (#1751 起在 init 里搬)
const OLD_MAIL = ["mail", "mail_conf", "mail_fwd"];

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
  ];
}

/**
 * Hub 唤醒 init 里的表结构 (#1751): 原来第一次用到才建的表, 补的列, 回填, 旧表搬迁与删除都在这里第一次执行, 请求与插件入口里不再有;
 * 建表都是 IF NOT EXISTS, 判旧表都用 pragma_table_info, 跑过的由 SchemaVer 记在 schema_ver 那一行, 搬完以后唤醒 0 读 0 写 (不进迁移账本: 账本每多一个键每次唤醒多读两行)。
 */
export async function initSchema(core: Core, sql: SqlStorage, tx: Tx): Promise<void> {
  topicSchema(sql);
  dispatchFailSchema(core);
  core.e2e?.table();
  new TrustedIps(sql).table();
  core.chats.legacy.table();
  core.l2a.sense.init();
  core.psettings.init();
  core.shares.schema();
  core.l2a.schema();
  tx(() => core.chats.favs());
  dropSeenLegacy(sql);
  if (!core.chats.feed.moved()) await core.chats.feed.ready(core);
  if (OLD_MAIL.some((t) => hasTable(sql, t))) await mailSvc({ core }).init().catch((e: unknown) => console.error("邮件旧表搬进 D1 失败:", e));
  if (hubWorkflowLeft(sql)) await core.workflow?.d.ensure().catch((e: unknown) => console.error("工作流旧表搬进 D1 失败:", e));
}
