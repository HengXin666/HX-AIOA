import { adoptSettingsAvatar, type Acct } from "./accounts/adopt-avatar";
import { sessionSchema } from "./accounts/directory";
import { avatarMigrations } from "./avatar/migrate";
import { avatarSchema } from "./avatar/store";
import { TrustedIps } from "./accounts/trusted";
import { GRP_IDS_DONE_KEY, migrateGroupIds } from "./chat-ids-migrate";
import type { Core } from "./core";
import { dispatchFailSchema } from "./ctx/dispatch-fail";
import { quantDaySchema } from "./ctx/quant-day";
import { handoffObsSchema } from "./ctx/handoff-store";
import { READ_DONE_KEY } from "./feed-signals";
import { FILE_REBUILT_KEY, rebuildFileTable } from "./files/store";
import { dropSeenLegacy } from "./hxoa/seen-store";
import { markDone, type Migration } from "./migrations";
import { NOTIFY_DONE_KEY, PROJECTS_DONE_KEY } from "./projects/constants";
import { migrateProjects } from "./projects/migrate";
import { bindingSchema } from "./topic/binding-store";
import { dropStatTriggers, migrateStatV2, topicSchema } from "./topic/store";
import { packStat } from "./topic/sum";
import { spaceSchema } from "./space/store";
import { threadSchema } from "./ctx/thread-store";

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
    // file 表改 WITHOUT ROWID (#1893): 每行搬一次 (一次性约等于行数的写), 之后每个附件登记少写主键自动索引那 1 行
    { keys: [FILE_REBUILT_KEY], run: () => tx(() => (rebuildFileTable(sql), markDone(sql, FILE_REBUILT_KEY))) },
    // 头像统一 (#2123): 第 1 步本库同步做完, 第 2 步问网关不等, 没全对上下次唤醒再试
    ...avatarMigrations(core, sql),
  ];
}

/** init 里的一步出错只记日志 (#1751): 旧库或坏数据上 init 不抛, 否则整个 Hub 起不来; 没建成的表留给请求时的懒建 (守门会记一行)。 */
async function step(label: string, fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.error(`init 表结构 ${label} 失败:`, e);
  }
}

/**
 * Hub 唤醒 init 里的表结构 (#1751): 原来第一次用到才建的表, 补的列, 回填, 旧表搬迁与删除都在这里第一次执行, 请求与插件入口里不再有;
 * 建表都是 IF NOT EXISTS, 判旧表都用 pragma_table_info, 跑过的由 SchemaVer 记在 schema_ver 那一行, 搬完以后唤醒 0 读 0 写 (不进迁移账本: 账本每多一个键每次唤醒多读两行)。
 * 有意不挪的例外: 邮件 (mail, mail_conf, mail_fwd) 与工作流 (wf_*) 旧表搬进 D1, 信息流旧表 (feed_signal) 搬到 VPS, 仍在第一次用到时跑 (收第一封信 / 第一次用工作流 / 第一次读会话列表),
 * 它们是线上早已跑完的一次性数据搬迁, 挪进 init 只会让每个旧库的唤醒多等一次 D1 或 VPS (搬不动时每次冷唤醒都重试); 真碰上旧库时守门记一次日志。
 */
export async function initSchema(core: Core, sql: SqlStorage, tx: Tx): Promise<void> {
  await step("议题", () => topicSchema(sql));
  await step("原话绑定", () => bindingSchema(sql));
  await step("协作线程", () => threadSchema(core.ctx.store.sql));
  await step("作用域文件", () => spaceSchema(sql));
  await step("派发失败", () => dispatchFailSchema(core));
  await step("每日汇总", () => quantDaySchema(core.ctx.store.sql));
  await step("交接观测", () => handoffObsSchema(core.ctx.store.sql));
  await step("测试群", () => core.e2e?.table());
  await step("登录 IP", () => new TrustedIps(sql).table());
  await step("登录会话", () => sessionSchema(sql));
  await step("旧令牌计量", () => core.chats.legacy.table());
  await step("感知", () => core.l2a.sense.init());
  await step("插件设置", () => core.psettings.init());
  await step("共享", () => core.shares.schema());
  await step("插件", () => core.l2a.schema());
  await step("收藏", () => tx(() => core.chats.favs()));
  await step("hxoa 旧表", () => dropSeenLegacy(sql));
  await step("头像", () => avatarSchema(sql));
}
