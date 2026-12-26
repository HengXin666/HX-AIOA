import { CTX_MENTION_PREFIX, type Envelope } from "@hx-aioa/protocol";
import { hasTable } from "../schema";
import type { TopicStatRow } from "../store";

// 议题汇总每议题一行 (topic_sum): 发进来的按发送者 o, 收进来的按发送者 c, 被 @ 过的外接令牌 m, 水位 w (之后的待并不写库, 读时沿 ev_topic 现算);
// 冷读一个议题只读 1 行, 写时整行改写一次 (同一次入库改到的议题各写 1 行)
export type Own = [who: string, name: string | null, type: string | null, n: number, last: number, first: number];
export type Col = [who: string, name: string | null, type: string | null, first: number];
export type Sum = { w: number | null; o: Own[]; c: Col[]; m: string[] };
export type Pend = { seq: number; ts: number; who: string; name: string | null; type: string | null };
/** 读缓存的一项: 汇总行 (与库同步改) 加待并 (没装着为 undefined)。 */
export type Cached = { s: Sum; p?: Pend[] };

export const emptySum = (): Sum => ({ w: null, o: [], c: [], m: [] });

const WHO = (r: string) => `COALESCE(json_extract(${r}.body, '$.by'), json_extract(${r}.body, '$.source.id'))`;
const NAME = (r: string) => `json_extract(${r}.body, '$.source.name')`;
const TYPE = (r: string) => `json_extract(${r}.body, '$.source.type')`;
// 提及列表文本里找带引号的 mention, 与原读时现算的 mine 同一判法
const HAS = (r: string) => `instr(COALESCE(json_extract(${r}.body, '$.mentions'), ''), ?) > 0`;
const CTX_ONLY = `substr(m.value, 1, ${CTX_MENTION_PREFIX.length}) = '${CTX_MENTION_PREFIX}'`;
const SRC_MENTION = 2;
const SRC_MARK = 9;

// 旧的多行汇总 topic_stat (#1418 #1450 #1616): 只在建 topic_sum 时当中间表用, 打包后删掉
const STAT_DDL = "CREATE TABLE IF NOT EXISTS topic_stat (topic INTEGER NOT NULL, src INTEGER NOT NULL, who TEXT NOT NULL, name TEXT, type TEXT, n INTEGER NOT NULL, last INTEGER NOT NULL, first INTEGER NOT NULL, PRIMARY KEY (topic, src, who)) WITHOUT ROWID";
const OWN_FILL = `INSERT OR IGNORE INTO topic_stat SELECT topic, 0, ${WHO("ev")} AS w, ${NAME("ev")}, ${TYPE("ev")}, COUNT(*), MAX(ts), MIN(seq) FROM ev WHERE topic IS NOT NULL AND gone IS NULL GROUP BY topic, w`;
const COLLECT = `INSERT OR IGNORE INTO topic_stat SELECT t.id, 1, ${WHO("e")} AS w, ${NAME("e")}, ${TYPE("e")}, 0, 0, MIN(e.seq) FROM topic t JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value WHERE e.gone IS NULL GROUP BY t.id, w`;
export const MENTION_FILL = `INSERT OR IGNORE INTO topic_stat SELECT e.topic, ${SRC_MENTION}, m.value AS w, NULL, NULL, 1, 0, MIN(e.seq) FROM ev e JOIN json_each(e.body, '$.mentions') m WHERE e.topic IS NOT NULL AND e.gone IS NULL AND ${CTX_ONLY} GROUP BY e.topic, w`;
export const MENTION_COLLECT = `INSERT OR IGNORE INTO topic_stat SELECT t.id, ${SRC_MENTION}, m.value AS w, NULL, NULL, 1, 0, MIN(e.seq) FROM topic t JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value JOIN json_each(e.body, '$.mentions') m WHERE e.gone IS NULL AND ${CTX_ONLY} GROUP BY t.id, w`;
// 老代码覆盖后 first 可能悬空 (读时才补), 迁移按 ev_topic 一次改对
export const FIRST_REPAIR = `UPDATE topic_stat SET first = m.f FROM (SELECT topic, ${WHO("ev")} AS w, MIN(seq) AS f FROM ev WHERE topic IS NOT NULL AND gone IS NULL GROUP BY topic, w) m WHERE topic_stat.topic = m.topic AND topic_stat.src = 0 AND topic_stat.who = m.w AND topic_stat.first != m.f`;

const SUM_DDL = "CREATE TABLE IF NOT EXISTS topic_sum (topic INTEGER PRIMARY KEY, body TEXT NOT NULL)";
const PACK = `INSERT INTO topic_sum (topic, body) SELECT topic, json_object('w', MAX(CASE WHEN src = ${SRC_MARK} THEN n END), 'o', json(json_group_array(json_array(who, name, type, n, last, first)) FILTER (WHERE src = 0)), 'c', json(json_group_array(json_array(who, name, type, first)) FILTER (WHERE src = 1)), 'm', json(json_group_array(who) FILTER (WHERE src = ${SRC_MENTION}))) FROM topic_stat WHERE true GROUP BY topic ON CONFLICT (topic) DO UPDATE SET body = excluded.body`;
const SUM_PUT = "INSERT INTO topic_sum (topic, body) VALUES (?, ?) ON CONFLICT (topic) DO UPDATE SET body = excluded.body";
// 按主键逐个取: IN (...) 与 json_each 都给每个 id 多算 1 行读, 逐个取每议题正好 1 行 (语句在 DO 进程内, 不另计次)
const SUM_GET = "SELECT body FROM topic_sum WHERE topic = ?";
const PENDING = `SELECT seq, ts, ${WHO("ev")} AS who, ${NAME("ev")} AS name, ${TYPE("ev")} AS type FROM ev WHERE topic = ? AND seq > ? AND gone IS NULL ORDER BY seq`;
// 删到首条或末条时补相邻的: 只在水位内找 (水位外的是待并, 读时另算, 算进汇总会在它撤回后留下旧的 last)
const FIRST_AFTER = `SELECT e.seq AS v FROM ev e WHERE e.topic = ? AND e.seq > ? AND e.seq <= ? AND e.gone IS NULL AND ${WHO("e")} = ? ORDER BY e.seq ASC LIMIT 1`;
const LAST_TS = `SELECT e.ts AS v FROM ev e WHERE e.topic = ? AND e.seq <= ? AND e.gone IS NULL AND ${WHO("e")} = ? ORDER BY e.seq DESC LIMIT 1`;
const LIVE_IN = `SELECT 1 AS v FROM ev e WHERE e.topic = ? AND e.gone IS NULL AND ${HAS("e")} LIMIT 1`;
const LIVE_COLLECTED = `SELECT 1 AS v FROM topic t JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value WHERE t.id = ? AND e.gone IS NULL AND ${HAS("e")} LIMIT 1`;
const COLLECTED_BY = "SELECT t.id AS v FROM topic t JOIN json_each(t.body, '$.collected') j WHERE j.value = ?";
const COL_OF = `SELECT ${WHO("e")} AS w, ${NAME("e")} AS name, ${TYPE("e")} AS type, MIN(e.seq) AS first FROM topic t JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value WHERE t.id = ? AND e.gone IS NULL GROUP BY w`;
const MENT_OF = `SELECT DISTINCT m.value AS w FROM topic t JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value JOIN json_each(e.body, '$.mentions') m WHERE t.id = ? AND e.gone IS NULL AND ${CTX_ONLY}`;

/** 汇总表在不在, 不在就建 (#1418 的整体回填经中间表 topic_stat 打包); 老库的 topic_stat 打包成每议题一行后删掉。 */
export function ensureSum(sql: SqlStorage): void {
  if (hasTable(sql, "topic_sum")) return;
  if (!hasTable(sql, "topic_stat")) {
    sql.exec(STAT_DDL);
    for (const q of [OWN_FILL, COLLECT, MENTION_FILL, MENTION_COLLECT]) sql.exec(q);
  }
  sql.exec(SUM_DDL);
  sql.exec(PACK);
  sql.exec("DROP TABLE IF EXISTS topic_stat");
}

/** Hub 启动迁移: 已有多行汇总的库打包一次; 没有的等第一次列议题再建。 */
export function packStat(sql: SqlStorage): void {
  if (hasTable(sql, "topic_stat")) ensureSum(sql);
}

const parse = (raw: string): Sum => {
  const v = JSON.parse(raw) as Partial<Sum>;
  return { w: v.w ?? null, o: v.o ?? [], c: v.c ?? [], m: v.m ?? [] };
};

export function readSums(sql: SqlStorage, ids: readonly number[]): Map<number, Sum> {
  const out = new Map<number, Sum>();
  for (const id of ids) {
    const raw = sql.exec<{ body: string }>(SUM_GET, id).toArray()[0]?.body;
    if (raw) out.set(id, parse(raw));
  }
  return out;
}

export const writeSum = (sql: SqlStorage, id: number, s: Sum): void => void sql.exec(SUM_PUT, id, JSON.stringify(s));

const one = (sql: SqlStorage, q: string, ...b: SqlStorageValue[]): number | null => sql.exec<{ v: number }>(q, ...b).toArray()[0]?.v ?? null;

/** 水位之后的活消息 (沿 ev_topic, 最多 FLUSH_N - 1 行)。 */
export const pendingOf = (sql: SqlStorage, topic: number, w: number): Pend[] =>
  sql
    .exec<Pend>(PENDING, topic, w)
    .toArray()
    .filter((r) => r.who != null)
    .map((r) => ({ ...r }));

/** 议题里这个发送者的一条没了 (撤回, 换走): 条数 -1, 删到首条或末条沿 ev_topic 补上相邻的; 没这人的行返回 false (不用写)。 */
export function dropOne(sql: SqlStorage, s: Sum, topic: number, who: string, seq: number, ts: number): boolean {
  const r = s.o.find((x) => x[0] === who);
  if (!r) return false;
  r[3] -= 1;
  if (r[3] <= 0) return (s.o = s.o.filter((x) => x !== r)), true;
  const w = s.w ?? Number.MAX_SAFE_INTEGER;
  if (r[5] === seq) r[5] = one(sql, FIRST_AFTER, topic, seq, w, who) ?? r[5];
  if (r[4] <= ts) r[4] = one(sql, LAST_TS, topic, w, who) ?? r[4];
  return true;
}

/** 攒满的待并按发送者合进汇总 (条数加, last 取大, first 取小, 名字类型取这批里最新一条), 水位推到最后一条。 */
export function fold(s: Sum, p: readonly Pend[]): void {
  for (const r of p) {
    const cur = s.o.find((x) => x[0] === r.who);
    if (!cur) s.o.push([r.who, r.name, r.type, 1, r.ts, r.seq]);
    else Object.assign(cur, { 3: cur[3] + 1, 4: Math.max(cur[4], r.ts), 5: Math.min(cur[5], r.seq) });
  }
  for (const who of new Set(p.map((r) => r.who))) {
    const top = p.filter((r) => r.who === who).reduce((a, r) => (r.seq > a.seq ? r : a));
    const cur = s.o.find((x) => x[0] === who)!;
    (cur[1] = top.name), (cur[2] = top.type);
  }
  s.w = Math.max(s.w ?? 0, ...p.map((r) => r.seq));
}

/** 一个外接令牌在议题里还被活消息 (发进来的与收进来的) @ 着没有。 */
export const mentioned = (sql: SqlStorage, topic: number, m: string): boolean => {
  const q = JSON.stringify(m);
  return one(sql, LIVE_IN, topic, q) !== null || one(sql, LIVE_COLLECTED, topic, q) !== null;
};

export const collectedBy = (sql: SqlStorage, seq: number): number[] => sql.exec<{ v: number }>(COLLECTED_BY, seq).toArray().map((r) => r.v);

/** 新开的议题: 收进来的消息的发送者与其中 @ 到的外接令牌并进汇总 (已有的不动)。 */
export function collectInto(sql: SqlStorage, s: Sum, id: number): void {
  for (const r of sql.exec<{ w: string | null; name: string | null; type: string | null; first: number }>(COL_OF, id).toArray()) if (r.w != null && !s.c.some((x) => x[0] === r.w)) s.c.push([r.w, r.name, r.type, r.first]);
  for (const r of sql.exec<{ w: string }>(MENT_OF, id).toArray()) if (!s.m.includes(r.w)) s.m.push(r.w);
}

/** 原地改了正文与 ts 的一条 (回合卡中间版, 落定): 在待并里就改那一项, 已并进汇总就把这人的 last 推到新 ts; 汇总变了返回 true。 */
export function retime(c: Cached, ev: Envelope, seq: number): boolean {
  const who = ev.by ?? ev.source?.id;
  if (!who) return false;
  if (c.s.w !== null && seq > c.s.w) {
    const r = c.p?.find((x) => x.seq === seq);
    if (r) Object.assign(r, { ts: ev.ts, name: ev.source?.name ?? null, type: ev.source?.type ?? null });
    return false;
  }
  const r = c.s.o.find((x) => x[0] === who);
  if (!r || ev.ts <= r[4]) return false;
  r[4] = ev.ts;
  return true;
}

/** 列表要的行: 汇总并上待并 (同一发送者条数加上, last / first 取大小, 名字类型取最新一条); 收进来的 topic 为空; mention 给了标 mine。 */
export function rowsOf(id: number, s: Sum, p: readonly Pend[], mention?: string): { id: number; row: TopicStatRow }[] {
  const mine = mention === undefined ? null : s.m.includes(mention) ? 1 : 0;
  const own = s.o.map(([who, name, type, n, last, first]) => ({ who, name, type, n, last, first }));
  for (const r of p) {
    const cur = own.find((x) => x.who === r.who);
    if (!cur) own.push({ who: r.who, name: r.name, type: r.type, n: 1, last: r.ts, first: r.seq });
    else Object.assign(cur, { n: cur.n + 1, last: Math.max(cur.last, r.ts), first: Math.min(cur.first, r.seq), name: r.name, type: r.type });
  }
  return [...own.map((r) => ({ id, row: { ...r, topic: id, mine } })), ...s.c.map(([who, name, type, first]) => ({ id, row: { who, name, type, n: 0, last: 0, first, topic: null, mine } }))];
}
