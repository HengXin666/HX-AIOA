import { CLOUD_PRODUCTS, CTX_PRODUCTS, TOKEN_AGENT_KINDS, manualProducts, tokenKindOf, type TokenAgentKind } from "@hx-aioa/protocol";
import { ensureColumns, stable } from "../schema";

// 外接令牌表的建表与一次性迁移 (拆自 store.ts, 行为不变): Hub 唤醒时 CtxStore 构造跑一次
const KIND = "json_extract(body, '$.kind')";
const PRODUCT = "json_extract(body, '$.product')";
const ALL_PRODUCTS = [...new Set<string>([...CTX_PRODUCTS, ...CLOUD_PRODUCTS])];
// #534 之前只有本机命令行颁发的令牌, 没种类也没产品的就是本地 Agent
const LEGACY_KIND: TokenAgentKind = "local";
// 桥接 (#672) 上线时刻 (取 2026-12-14 00:00 +08, 晚于部署), 之前颁发的网关 Hark 要迁
const BRIDGE_SINCE = 1797177600000;
// 还开着的转发 (等回调, 盯梢, 排队) 与落定的转发各一个部分索引 (#1043), store.ts 的查询写同一条件
export const OPEN = "state IN ('forwarded', 'watching', 'queued')";
export const SETTLED = "state IN ('replied', 'failed')";
// 一次性迁移的标记 (#1043): 种类按清单算, 清单变了标记跟着变, 重跑一次
const MARK_BRIDGED = "bridge-old-672";
const MARK_KINDS = "fix-kinds-586";

export function markCtx(sql: SqlStorage, k: string, v: string): void {
  sql.exec("INSERT INTO ctx_mark (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", k, v);
}

/** 建表, 改索引, 跑没跑过的一次性迁移; 返回 true 表示令牌行被改过, 调用方要删令牌快照。 */
export function ctxSchema(sql: SqlStorage): boolean {
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_grant (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, uid TEXT NOT NULL, body TEXT NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_grant_uid ON ctx_grant (uid)");
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_mark (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_snap (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
  const marks = new Map(stable<{ k: string; v: string }>(sql, "ctx_mark", "SELECT k, v FROM ctx_mark").map((r) => [r.k, r.v]));
  const resnap = fixKinds(sql, marks);
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_filter (uid TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (uid, id))");
  // 每把令牌在每个群最近一次送达的触发 (#330), 回帖的接力深度从这里接上; 一次送达最多写一行
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_cause (gid TEXT NOT NULL, room TEXT NOT NULL, seq INTEGER NOT NULL, hop INTEGER NOT NULL, PRIMARY KEY (gid, room)) WITHOUT ROWID");
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_bridge (gid TEXT NOT NULL, seq INTEGER NOT NULL, room TEXT NOT NULL, gateway TEXT NOT NULL, mid TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (gid, seq)) WITHOUT ROWID");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_bridge_mid ON ctx_bridge (gateway, mid)");
  ensureColumns(sql, "ctx_bridge", [["done", "INTEGER NOT NULL DEFAULT 0"], ["turn", "TEXT NOT NULL DEFAULT ''"], ["live", "TEXT NOT NULL DEFAULT ''"]]);
  // 回合卡的执行记录按 (群, 消息 seq) 找这次转发 (#1043): 原来 (room, at) 索引要读这个群一周的转发, 换成 (room, seq) 读一行, 写入代价不变
  sql.exec("DROP INDEX IF EXISTS ctx_bridge_room");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_bridge_rseq ON ctx_bridge (room, seq)");
  // 吊销了等每天清理的令牌 (#1043), 清理按它删, 不再 NOT IN 整表扫
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_gone (gid TEXT PRIMARY KEY) WITHOUT ROWID");
  // 按群开着的部分索引 (#21337): 读它的都改读内存 (bridge-open.ts), 删掉后每次转发, 改状态, 落定各少写一个索引行
  sql.exec("DROP INDEX IF EXISTS ctx_bridge_open");
  sql.exec(`CREATE INDEX IF NOT EXISTS ctx_bridge_settled ON ctx_bridge (done) WHERE ${SETTLED}`);
  // 按令牌的开着的转发 (#1043 片6): 判坑位, 排队, 回调落定, 盯梢只碰这把令牌开着的几行, 不扫它一周的历史
  sql.exec(`CREATE INDEX IF NOT EXISTS ctx_bridge_gopen ON ctx_bridge (gid) WHERE ${OPEN}`);
  // 跨群读 (#723): 为 task 群的任务读了 room 群 (或被拦, denied 是原因), 进那一回合的执行记录; 只记跨群的
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_read (gid TEXT NOT NULL, task TEXT NOT NULL, room TEXT NOT NULL, what TEXT NOT NULL, denied TEXT NOT NULL, at INTEGER NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_read_task ON ctx_read (gid, task, at)");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_read_at ON ctx_read (at)");
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_session (gid TEXT NOT NULL, room TEXT NOT NULL, account TEXT NOT NULL, project TEXT NOT NULL, PRIMARY KEY (gid, room)) WITHOUT ROWID");
  // #816 的已带段指纹表, #854 改成只在新开对话时带后不再用
  sql.exec("DROP TABLE IF EXISTS ctx_said");
  return bridgeOld(sql, marks) || resnap;
}

/** 桥接上线 (#672) 前接入的网关 Hark 被固定成 "只有我能 @" (#635), 改成群里所有人; 每把只改一次 (bridged), 之后接入人再改的不动; 整表只扫一次。 */
function bridgeOld(sql: SqlStorage, marks: Map<string, string>): boolean {
  if (marks.has(MARK_BRIDGED)) return false;
  sql.exec(
    `UPDATE ctx_grant SET body = json_set(body, '$.mention', json('{"mode":"all"}'), '$.bridged', 1) WHERE json_extract(body, '$.target.gateway') IS NOT NULL AND json_extract(body, '$.bridged') IS NULL AND json_extract(body, '$.created') < ? AND ${PRODUCT} IN (SELECT value FROM json_each(?))`,
    BRIDGE_SINCE,
    JSON.stringify(manualProducts()),
  );
  markCtx(sql, MARK_BRIDGED, "1");
  return true;
}

/** 种类按数据重算 (#586), 同 tokenKindOf: 只在一张清单里的产品定种类 (如 #534 时补成本地的 Hark 改成用户触发), 否则留存的种类; 既没种类也没产品的是 #534 前本机命令行颁发的; 一条 UPDATE 只写变了的行; 清单没变不再扫 (新颁发的令牌自带种类)。 */
function fixKinds(sql: SqlStorage, marks: Map<string, string>): boolean {
  const arms = TOKEN_AGENT_KINDS.map((k) => [JSON.stringify(ALL_PRODUCTS.filter((p) => tokenKindOf(undefined, p) === k)), k]);
  const args = [...arms.flat(), JSON.stringify(TOKEN_AGENT_KINDS), LEGACY_KIND];
  const sig = JSON.stringify(args);
  if (marks.get(MARK_KINDS) === sig) return false;
  const want = `CASE ${arms.map(() => `WHEN ${PRODUCT} IN (SELECT value FROM json_each(?)) THEN ?`).join(" ")} WHEN ${KIND} IN (SELECT value FROM json_each(?)) THEN ${KIND} ELSE ? END`;
  sql.exec(`UPDATE ctx_grant SET body = json_set(body, '$.kind', ${want}) WHERE ${KIND} IS NOT ${want}`, ...args, ...args);
  markCtx(sql, MARK_KINDS, sig);
  return true;
}
