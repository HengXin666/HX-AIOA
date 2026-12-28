import { DISPATCH_DAY_WIDTH, DISPATCH_STATS_WINDOW_MS, dispatchFailQuant, dispatchStatsCount, dispatchTotalsOf, emptyFailCounts, quantHourFloor, quantSum, type DispatchFailWindow, type DispatchStatsRow } from "@hx-aioa/protocol";
import { DISPATCH_DECLINE_KINDS, DISPATCH_DECLINE_RE, DISPATCH_SAID_MAX, declineOf, declineRecheck, PATH_DISPATCH_FAILS, dispatchFailOf, dispatchRefused, refusedLive, type CtxAgentRefused, type CtxGrant, type DispatchFailKind, type DispatchFailRow, type DispatchFails } from "@hx-aioa/protocol";
import { GET } from "../constants";
import { type Core, ROOM, type Route, route } from "../core";
import { json } from "../http";
import { roleIn } from "../room-access";
import { aop } from "../aop/run";
import type { Bridge } from "./store";
import { stable } from "../schema-ver";
import { agentsTouch } from "./agents-touch";
import { dispatchDaysFill } from "./dispatch-stats";
import { quantDays } from "./quant-day";

// 派活没接成 (#1294): 回合落定出错时经切点分四类, 一人一类一行记次数与最后一次原话; 一次失败写 1 行, 读按颁发人走主键前缀
const POINT = "dispatch.fail.classify";
const TABLE = "CREATE TABLE IF NOT EXISTS ctx_fail (uid TEXT NOT NULL, gateway TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (uid, gateway, agent, kind)) WITHOUT ROWID";
const UPSERT = "INSERT INTO ctx_fail (uid, gateway, agent, kind, body) VALUES (?, ?, ?, ?, ?) ON CONFLICT (uid, gateway, agent, kind) DO UPDATE SET body = json_set(excluded.body, '$.count', coalesce(json_extract(ctx_fail.body, '$.count'), 0) + 1)";
// 每人一行汇总 (#1696): 存 failRows 的整份结果, 冷唤醒读 1 行, 不再按颁发人整读 ctx_fail; 只在 noteFail 改写, 缺了从 ctx_fail 重建
const SUM = "CREATE TABLE IF NOT EXISTS ctx_fail_sum (uid TEXT PRIMARY KEY, rows TEXT NOT NULL) WITHOUT ROWID";
const SUM_PUT = "INSERT INTO ctx_fail_sum (uid, rows) VALUES (?, ?) ON CONFLICT (uid) DO UPDATE SET rows = excluded.rows";
const ready = new WeakSet<SqlStorage>();
// 颁发人名下的记录只在 noteFail 与存量复核时变: 按存储缓存解析好的行, 人员池每个网关, 选人闸门, agents 计数不再各读一遍 ctx_fail
const cache = new WeakMap<SqlStorage, Map<string, readonly DispatchFailRow[]>>();
const cacheOf = (sql: SqlStorage) => cache.get(sql) ?? (cache.set(sql, new Map()), cache.get(sql)!);
const keyOf = (gateway: string, agentId: string) => `${gateway}\u0000${agentId}`;

/** 建表与存量复核 (#1751): Hub 的 init 里先跑一次, 请求里的 sqlOf 只剩内存判断。 */
export const dispatchFailSchema = (core: Core): void => void sqlOf(core);

function sqlOf(core: Core): SqlStorage {
  const sql = core.ctx.store.sql;
  if (!ready.has(sql)) (sql.exec(TABLE), sql.exec(SUM), recheck(core, sql), ready.add(sql));
  return sql;
}

// 存量复核 (#1328, #1840, #1853 再跑一次), 每个存储每个记号只跑一次 (ctx_mark): 拒接类按现规则重判, 不再算拒接的删掉 (那次转发记录的 failed 改回 replied),
// 类别记错的 (宿主策略不接记成工作区没开) 并到新类别, 转发记录的原因按新类别重写 (declineOf 的 why); 人员池与选人闸门随之改
const RECHECK_MARK = "fail_recheck_1853";
function recheck(core: Core, sql: SqlStorage): void {
  if (stable(sql, "ctx_mark", "SELECT 1 FROM ctx_mark WHERE k = ?", RECHECK_MARK).length) return;
  const marks = DISPATCH_DECLINE_KINDS.map(() => "?").join(", ");
  for (const r of sql.exec<{ uid: string; gateway: string; agent: string; kind: string; body: string }>(`SELECT uid, gateway, agent, kind, body FROM ctx_fail WHERE kind IN (${marks})`, ...DISPATCH_DECLINE_KINDS).toArray()) {
    const body = JSON.parse(r.body) as DispatchFailRow;
    const kind = declineRecheck(r.kind as DispatchFailKind, body.said ?? "");
    if (kind === r.kind) continue;
    sql.exec("DELETE FROM ctx_fail WHERE uid = ? AND gateway = ? AND agent = ? AND kind = ?", r.uid, r.gateway, r.agent, r.kind);
    if (kind) sql.exec(UPSERT, r.uid, r.gateway, r.agent, kind, JSON.stringify({ ...body, kind }));
  }
  for (const b of sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE state = 'failed' AND (reason LIKE '它回复工作区没开 (%' OR reason LIKE '它回复拒绝接活 (%')").toArray()) {
    const m = DISPATCH_DECLINE_RE.exec(b.reason);
    if (!m) continue;
    const was: DispatchFailKind = m[1] === "工作区没开" ? "no_workspace" : "policy_refused";
    const d = declineOf(m[2]!);
    if (!d) core.ctx.store.bridge({ ...b, state: "replied", reason: "" });
    else if (d.kind !== was) core.ctx.store.bridge({ ...b, reason: d.why });
  }
  sql.exec("INSERT INTO ctx_mark (k, v) VALUES (?, '1') ON CONFLICT (k) DO UPDATE SET v = excluded.v", RECHECK_MARK);
  sql.exec("DELETE FROM ctx_fail_sum");
  cache.delete(sql);
}

const newestFirst = (rows: DispatchFailRow[]) => rows.sort((a, b) => b.at - a.at);

// 内存, 汇总行, 都没有才整读 ctx_fail 并补上汇总
function rowsOf(sql: SqlStorage, uid: string): readonly DispatchFailRow[] {
  const by = cacheOf(sql);
  let rows = by.get(uid);
  if (rows) return rows;
  const sum = sql.exec<{ rows: string }>("SELECT rows FROM ctx_fail_sum WHERE uid = ?", uid).toArray()[0];
  if (sum) rows = JSON.parse(sum.rows) as DispatchFailRow[];
  else {
    rows = newestFirst(sql.exec<{ body: string }>("SELECT body FROM ctx_fail WHERE uid = ?", uid).toArray().map((r) => JSON.parse(r.body) as DispatchFailRow));
    sql.exec(SUM_PUT, uid, JSON.stringify(rows));
  }
  by.set(uid, rows);
  return rows;
}

/** 颁发人名下的全部记录, 最近的在前。 */
export function failRows(core: Core, uid: string): DispatchFailRow[] {
  return rowsOf(sqlOf(core), uid).map((r) => ({ ...r }));
}

/** 冷却里的拒接 (网关 + Agent → 最近一次拒接); 人员池标记与选人闸门用。只认 30 分钟内的 (#2234), 更早的不再挡, 记录照留计次数。 */
export function refusedOf(core: Core, uid: string, now = Date.now()): Map<string, CtxAgentRefused> {
  const out = new Map<string, CtxAgentRefused>();
  for (const r of failRows(core, uid)) {
    const k = keyOf(r.gateway, r.agentId);
    if (dispatchRefused(r.kind) && refusedLive(r, now) && !out.has(k)) out.set(k, { kind: r.kind, at: r.at, said: r.said });
  }
  return out;
}
export const refusedAt = (map: Map<string, CtxAgentRefused>, gateway: string, agentId: string) => map.get(keyOf(gateway, agentId));

/** 取消重开 (#1821): 这人记过的 工作区没开 清掉 (重新接时已带工作区), 别的拒接类照留; 返回清了没有。 */
export function clearNoWorkspace(core: Core, uid: string, gateway: string, agentId: string): boolean {
  const sql = sqlOf(core);
  const cur = rowsOf(sql, uid);
  const hit = (r: DispatchFailRow) => r.gateway === gateway && r.agentId === agentId && r.kind === "no_workspace";
  if (!cur.some(hit)) return false;
  sql.exec("DELETE FROM ctx_fail WHERE uid = ? AND gateway = ? AND agent = ? AND kind = 'no_workspace'", uid, gateway, agentId);
  const next = cur.filter((r) => !hit(r));
  sql.exec(SUM_PUT, uid, JSON.stringify(next));
  cacheOf(sql).set(uid, next);
  agentsTouch(); // 拒接变了, 人员池镜像重算 (#1803)
  return true;
}

export type FailNote = { room: string; seq: number; topic?: number; reason: string; decline?: DispatchFailKind; said: string };

/** 回合落定出错时调: 过切点分类, 四类之一才写; seq / topic 是原话那条消息 (超时没有原话就是派活那条 @)。 */
export async function noteFail(core: Core, g: CtxGrant, x: FailNote, now = Date.now()): Promise<DispatchFailKind | undefined> {
  if (!g.target) return undefined;
  const input = { grant: g, room: x.room, seq: x.seq, reason: x.reason, ...(x.decline ? { decline: x.decline } : {}), said: x.said };
  const out = await aop.run(core, POINT, input, async (y) => ({ kind: dispatchFailOf(y), said: y.said || y.reason }));
  if (!out.kind) return undefined;
  const t = g.target;
  const row: DispatchFailRow = { gateway: t.gateway, agentId: t.agentId, ...(t.accountId ? { accountId: t.accountId } : {}), name: g.name, kind: out.kind, count: 1, at: now, said: out.said.slice(0, DISPATCH_SAID_MAX), room: x.room, seq: x.seq, ...(x.topic ? { topic: x.topic } : {}) };
  const sql = sqlOf(core);
  const cur = rowsOf(sql, g.uid);
  sql.exec(UPSERT, g.uid, t.gateway, t.agentId, out.kind, JSON.stringify(row));
  // 汇总按 UPSERT 同样的计次规则改: 同人同类换成这次的, 次数接着加
  const same = (r: DispatchFailRow) => r.gateway === t.gateway && r.agentId === t.agentId && r.kind === out.kind;
  const next = newestFirst([{ ...row, count: (cur.find(same)?.count ?? 0) + 1 }, ...cur.filter((r) => !same(r))]);
  sql.exec(SUM_PUT, g.uid, JSON.stringify(next));
  cacheOf(sql).set(g.uid, next);
  agentsTouch();
  return out.kind;
}

/** 近 3 天看得到的群里没接成的次数与同窗口派活数 (#1736, 分母): 读内存里的转发行 (同回执观测那份, 开着的也在内存), 口径同调度统计; 上一个 3 天取每日汇总。 */
export function failWindow(core: Core, sees: (room: string) => boolean, now = Date.now(), mine: (gid: string) => boolean = () => true): { counts: Record<DispatchFailKind, number>; win: DispatchFailWindow } {
  const since = now - DISPATCH_STATS_WINDOW_MS;
  const rows = [...core.ctx.store.settledLong(since), ...core.ctx.store.openTurns()].filter((r) => sees(r.room) && mine(r.gid)) as DispatchStatsRow[];
  const counts = emptyFailCounts();
  let failed = 0;
  let timeout = 0;
  let sent = 0;
  for (const c of dispatchStatsCount(rows, since, now).values()) {
    sent += c.sent;
    failed += c.failed;
    timeout += c.timeout;
    for (const k of Object.keys(counts) as DispatchFailKind[]) counts[k] += c.kinds[k];
  }
  const known = counts.policy_refused + counts.no_workspace + counts.no_quota;
  dispatchDaysFill(core, now);
  const to = quantHourFloor(since);
  const { days, complete } = quantDays(core.ctx.store.sql, "dispatch", to - DISPATCH_STATS_WINDOW_MS, to);
  const p = complete ? dispatchTotalsOf(quantSum(days, to - DISPATCH_STATS_WINDOW_MS, to, DISPATCH_DAY_WIDTH, sees)) : undefined;
  return { counts, win: { since, windowMs: DISPATCH_STATS_WINDOW_MS, total: failed + timeout, sent, other: Math.max(0, failed - known), ...(p ? { prev: { total: p.failed + p.timeout, sent: p.sent } } : {}) } };
}

/** 看的人能看到的群里的记录 (每人累计) 与近 3 天四类次数。 */
export function failsFor(core: Core, uid: string, sees: (room: string) => boolean, now = Date.now()): DispatchFails {
  const rows = failRows(core, uid).filter((r) => sees(r.room));
  const { counts, win } = failWindow(core, sees, now);
  return { rows, counts, now, win, quant: dispatchFailQuant(win) };
}

/** GET /api/v1/dispatch/fails: 主人看自己派出的活, 只给看得到的群。 */
export const DISPATCH_FAIL_ROUTES: Route[] = [
  route(GET, PATH_DISPATCH_FAILS, ROOM, async ({ core, who }) => json(failsFor(core, who.owner ? core.users.ownerId() : (who.member?.user.id ?? ""), (room) => roleIn(core, who, room) !== null))),
];
