import { AsyncLocalStorage } from "node:async_hooks";
import { manualProducts, type CtxGrant } from "@hx-aioa/protocol";
import { ensureColumns, stable } from "../schema";
import { bindQuotaBook } from "../cloud-agent/quota-known";
import { renewSchema } from "./renew-audit";

// 外接令牌表的建表与一次性迁移 (拆自 store.ts, 行为不变): Hub 唤醒时 CtxStore 构造跑一次
export const PRODUCT = "json_extract(body, '$.product')";
// 桥接 (#672) 上线时刻 (取 2026-12-14 00:00 +08, 晚于部署), 之前颁发的网关 Hark 要迁
const BRIDGE_SINCE = 1797177600000;
// 还开着的转发 (等回调, 盯梢, 排队) 与落定的转发各一个部分索引 (#1043), store.ts 的查询写同一条件
export const OPEN = "state IN ('forwarded', 'watching', 'queued')";
export const SETTLED = "state IN ('replied', 'failed')";
// 一次性迁移的标记 (#1043): 种类按清单算, 清单变了标记跟着变, 重跑一次
const MARK_BRIDGED = "bridge-old-672";

export function markCtx(sql: SqlStorage, k: string, v: string): void {
  sql.exec("INSERT INTO ctx_mark (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", k, v);
}

/** 建表, 改索引, 跑桥接迁移; 返回迁移标记 (store.ts 的种类重算接着用) 与令牌行是否被改过 (要删令牌快照)。 */
export function ctxSchema(sql: SqlStorage): { marks: Map<string, string>; resnap: boolean } {
  bindQuotaBook(sql); // 额度读数簿 (#1808) 落在 Hub 的库里
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_grant (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, uid TEXT NOT NULL, body TEXT NOT NULL)");
  // (uid) 索引没有查询用到 (令牌按 id 与 hash 读, 删时 id 走主键), 每插删一把多写一个索引行 (#1887): 删掉
  sql.exec("DROP INDEX IF EXISTS ctx_grant_uid");
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_mark (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_snap (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
  const marks = new Map(stable<{ k: string; v: string }>(sql, "ctx_mark", "SELECT k, v FROM ctx_mark").map((r) => [r.k, r.v]));
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_filter (uid TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (uid, id))");
  // 每把令牌在每个群最近一次送达的触发 (#330), 回帖的接力深度从这里接上; 一次送达最多写一行
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_cause (gid TEXT NOT NULL, room TEXT NOT NULL, seq INTEGER NOT NULL, hop INTEGER NOT NULL, PRIMARY KEY (gid, room)) WITHOUT ROWID");
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_bridge (gid TEXT NOT NULL, seq INTEGER NOT NULL, room TEXT NOT NULL, gateway TEXT NOT NULL, mid TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (gid, seq)) WITHOUT ROWID");
  ensureColumns(sql, "ctx_bridge", [["done", "INTEGER NOT NULL DEFAULT 0"], ["turn", "TEXT NOT NULL DEFAULT ''"], ["live", "TEXT NOT NULL DEFAULT ''"], ["hold", "TEXT NOT NULL DEFAULT ''"]]); // hold (#2605): 急停 (paused) 或预算 (budget) 拦下的 @ 记成一行 failed, 重启后投递状态仍是 已拦下; 重发时清空
  // 回合卡的执行记录按 (群, 消息 seq) 找这次转发 (#1043): 原来 (room, at) 索引要读这个群一周的转发, 换成 (room, seq) 读一行, 写入代价不变
  sql.exec("DROP INDEX IF EXISTS ctx_bridge_room");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_bridge_rseq ON ctx_bridge (room, seq)");
  // 按 mid 找 (回调, 发送列表) 只要有 mid 的行 (#1591): 占坑时 mid 还是空串, 换成部分索引后占坑少写一个索引行
  sql.exec("DROP INDEX IF EXISTS ctx_bridge_mid");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_bridge_mid2 ON ctx_bridge (gateway, mid) WHERE mid != ''");
  // 发送列表按网关取最近一天 (#1360 回落): (gateway, mid) 要把这个网关一周的转发全读出来再排序, 换 (gateway, at) 按时间倒着读到条数上限就停
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_bridge_gat ON ctx_bridge (gateway, at) WHERE mid != ''");
  // 吊销了等每天清理的令牌 (#1043), 清理按它删, 不再 NOT IN 整表扫
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_gone (gid TEXT PRIMARY KEY) WITHOUT ROWID");
  // 吊销时刻 (#23111): 每天的清理只划一道 "到期" 线, 到期的分批摊进半小时清理删, 不在一次 cron 里逐把删完; 老行没有时刻按 0 (已到期)
  ensureColumns(sql, "ctx_gone", [["at", "INTEGER NOT NULL DEFAULT 0"]]);
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_gone_at ON ctx_gone (at)");
  // 按群开着的部分索引 (#21337): 读它的都改读内存 (bridge-open.ts), 删掉后每次转发, 改状态, 落定各少写一个索引行
  sql.exec("DROP INDEX IF EXISTS ctx_bridge_open");
  sql.exec(`CREATE INDEX IF NOT EXISTS ctx_bridge_settled ON ctx_bridge (done) WHERE ${SETTLED}`);
  // 按令牌的开着的转发 (#1043 片6): 判坑位, 排队, 回调落定, 盯梢只碰这把令牌开着的几行, 不扫它一周的历史
  sql.exec(`CREATE INDEX IF NOT EXISTS ctx_bridge_gopen ON ctx_bridge (gid) WHERE ${OPEN}`);
  // 近一段开着的按 seq (#1925): 冷装开着的行 (bridge-vps OPEN_RECENT_SQL) 不再递归枚举全部有转发的群; #1875 后库里只有叠层不可用时落下的行, 这个索引几乎不加写
  sql.exec(`CREATE INDEX IF NOT EXISTS ctx_bridge_oseq ON ctx_bridge (seq) WHERE ${OPEN}`);
  // 跨群读 (#723): 为 task 群的任务读了 room 群 (或被拦, denied 是原因), 进那一回合的执行记录; 只记跨群的
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_read (gid TEXT NOT NULL, task TEXT NOT NULL, room TEXT NOT NULL, what TEXT NOT NULL, denied TEXT NOT NULL, at INTEGER NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_read_task ON ctx_read (gid, task, at)");
  // 原 (at) 索引只给每天清理用, 每记一条要多写一个索引行 (#1868): 清理改按 rowid 切点 (pruneReads), 删掉它
  sql.exec("DROP INDEX IF EXISTS ctx_read_at");
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_session (gid TEXT NOT NULL, room TEXT NOT NULL, account TEXT NOT NULL, project TEXT NOT NULL, PRIMARY KEY (gid, room)) WITHOUT ROWID");
  // #816 的已带段指纹表, #854 改成只在新开对话时带后不再用
  sql.exec("DROP TABLE IF EXISTS ctx_said");
  renewSchema(sql); // 自动重接审计 (#2142)
  return { marks, resnap: bridgeOld(sql, marks) };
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

// 一次颁发 (#1626): 作用域里改令牌只记下 id, 结束时 (成败都算) 交给 flush 每把写一次行
const batchScope = new AsyncLocalStorage<Set<string>>();
export const grantBatch = {
  held: (): Set<string> | undefined => batchScope.getStore(),
  // 套在外层的一次里 (dispatch-bridge 套 issueAs) 就并进外层, 外层结束才写
  run: <T>(fn: () => Promise<T>, flush: (ids: Set<string>) => void): Promise<T> => {
    if (batchScope.getStore()) return fn();
    const ids = new Set<string>();
    return batchScope.run(ids, () => fn().finally(() => batchScope.run(undefined as unknown as Set<string>, () => flush(ids))));
  },
};

export type CtxCause = { seq: number; hop: number };
// 桥接 (#672): 群里 @ 经网关以接入人身份转给它的一次; mid 是网关消息 id, 回调的 replyTo 按它对上
// watching (#681 方案 A): 网关回调只说明第一条回复写完, 首段发回后接着盯会话, 停了才 replied
// queued (#723): 坑满排着队, 还没转; 轮到时改成 forwarded
export type BridgeState = "forwarded" | "watching" | "replied" | "failed" | "queued";
// 范围令牌在某群的上游对话 (#723): 第一次在该群转发时新开, 之后该群都进它
export type BridgeSession = { accountId: string; projectId: string };
// done: 落定 (回复或失败) 的时间, 状态行的出错只留一会儿按它算 (#681); watching 时是最近一条新回复的时间
// turn: 落定它的那次回调的 mid (插话并成一回合的几行同一个), 盯梢只动自己这一回合的行
// live: 盯梢最近取到的上游动态 (#712), 进工作状态
export type Bridge = { gid: string; seq: number; room: string; gateway: string; mid: string; state: BridgeState; reason: string; at: number; done: number; turn?: string; live?: string; hold?: BridgeHoldKind };
/** 拦下的是哪种 (#2605): 急停或议题预算; 空串 (老行与正常转发) 是没拦。 */
export type BridgeHoldKind = "" | "paused" | "budget";

// 授权与转发行冻结后放进内存, 调用方改不到
export const freeze = <T>(v: T): T => {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    for (const x of Object.values(v)) freeze(x);
    Object.freeze(v);
  }
  return v;
};

// ctx/me 里取自令牌行的字段 (群议题 #22727): 这几样变了读副本才要作废, used joined 这类不算
const meOf = (g: CtxGrant) => JSON.stringify([g.name, g.scope, g.perms, g.triggers, g.expires]);
export const meMoved = (old: CtxGrant | undefined, next: CtxGrant): boolean => !!old && meOf(old) !== meOf(next);

// 跨群读记录的清理切点 (#1868): 每次清理记下此刻最大 rowid, 记过一周的切点之前的行都超期 (rowid 随写入单增, at 同序); 多留不到一天, 读执行记录按时间窗不受影响
const MARK_READ_CUTS = "read-cuts-1868";

export function pruneReads(sql: SqlStorage, now: number, keepMs: number): void {
  const raw = sql.exec<{ v: string }>("SELECT v FROM ctx_mark WHERE k = ?", MARK_READ_CUTS).toArray()[0]?.v;
  let cuts: [number, number][] = raw ? (JSON.parse(raw) as [number, number][]) : [];
  const old = cuts.filter(([at]) => at <= now - keepMs);
  const cut = old.length ? Math.max(...old.map(([, id]) => id)) : 0;
  if (cut) sql.exec("DELETE FROM ctx_read WHERE rowid <= ?", cut);
  const top = sql.exec<{ id: number | null }>("SELECT MAX(rowid) AS id FROM ctx_read").one().id ?? 0;
  cuts = [...cuts.filter(([at]) => at > now - keepMs), ...(top > cut ? [[now, top] as [number, number]] : [])];
  markCtx(sql, MARK_READ_CUTS, JSON.stringify(cuts));
}
