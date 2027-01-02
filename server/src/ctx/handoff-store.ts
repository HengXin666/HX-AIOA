import { QUANT_DAY_MS, quantDayOf, type HandoffEnd, type HandoffObs } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { SEP, vpsStore } from "../feed-store";

// 交接观测的存取 (#2420): 先存主人 VPS 的 pstore (aioa.handoff_obs, 0 行 CF 写), 存不进时写 Hub 表 handoff_obs; 本实例内存留最近的行
// 键: o␟日␟群␟seq␟接活方 一行观测; l␟群␟接活方 上一手交给它的那件事; c␟落定日␟这件事␟群␟seq␟接活方 落定为完成的回合 (追问按件按天列)
export const NS_HANDOFF_OBS = "aioa.handoff_obs";
const [ROW, LAST, DONE] = ["o", "l", "c"];
const PAGE = 500;
const MEM_MAX = 5000;
export const HANDOFF_OBS_KEEP_MS = 7 * QUANT_DAY_MS;

const TABLE = "CREATE TABLE IF NOT EXISTS handoff_obs (room TEXT NOT NULL, seq INTEGER NOT NULL, to_id TEXT NOT NULL, at INTEGER NOT NULL, topic TEXT NOT NULL, from_id TEXT NOT NULL, hop INTEGER NOT NULL, cut INTEGER NOT NULL, settled INTEGER, fin TEXT, quiet INTEGER, chased INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (room, seq, to_id)) WITHOUT ROWID";
// 退化时主人在议题里追问按议题找; 其余按主键 (群, seq) 前缀
const INDEX = "CREATE INDEX IF NOT EXISTS handoff_obs_topic ON handoff_obs (topic)";
// VPS 掉线退化时的两条读 (#2604): 上一手按 (群, 接活方) 倒着取一条, 报告与每天清理按时刻范围; 没索引时前者扫全群, 后者扫全表
const INDEX_TO = "CREATE INDEX IF NOT EXISTS handoff_obs_to ON handoff_obs (room, to_id, seq)";
const INDEX_AT = "CREATE INDEX IF NOT EXISTS handoff_obs_at ON handoff_obs (at)";
const PUT = `INSERT INTO handoff_obs (room, seq, to_id, at, topic, from_id, hop, cut, settled, fin, quiet, chased) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (room, seq, to_id) DO UPDATE SET settled = excluded.settled, fin = excluded.fin, quiet = excluded.quiet, chased = excluded.chased`;
const COLS = "room, seq, to_id, at, topic, from_id, hop, cut, settled, fin, quiet, chased";
const BY_KEY = `SELECT ${COLS} FROM handoff_obs WHERE room = ? AND seq = ?`;
export const LAST_TO = "SELECT topic FROM handoff_obs INDEXED BY handoff_obs_to WHERE room = ? AND to_id = ? ORDER BY seq DESC LIMIT 1";
const DONE_IN = `SELECT ${COLS} FROM handoff_obs WHERE topic = ? AND fin = 'done' AND settled >= ?`;
export const RANGE = `SELECT ${COLS} FROM handoff_obs WHERE at >= ? AND at < ?`;

type Row = { room: string; seq: number; to_id: string; at: number; topic: string; from_id: string; hop: number; cut: number; settled: number | null; fin: string | null; quiet: number | null; chased: number };
const obsOf = (r: Row): HandoffObs => ({
  at: r.at,
  room: r.room,
  seq: r.seq,
  topic: r.topic,
  from: r.from_id,
  to: r.to_id,
  hop: r.hop,
  cut: r.cut === 1,
  ...(r.settled !== null ? { settledAt: r.settled } : {}),
  ...(r.fin ? { end: r.fin as HandoffEnd } : {}),
  ...(r.quiet !== null ? { quietMs: r.quiet } : {}),
  ...(r.chased ? { chased: true } : {}),
});

/** 建表: Hub 的 init 里跑一次 (#1751); VPS 在时这张表一直是空的。 */
export const handoffObsSchema = (sql: SqlStorage): void => void (sql.exec(TABLE), sql.exec(INDEX), sql.exec(INDEX_TO), sql.exec(INDEX_AT));

const key = (...parts: (string | number)[]) => parts.map(String).join(SEP);
const rowKey = (o: Pick<HandoffObs, "at" | "room" | "seq" | "to">) => key(ROW, quantDayOf(o.at), o.room, o.seq, o.to);
const idOf = (o: Pick<HandoffObs, "room" | "seq" | "to">) => `${o.room}|${o.seq}|${o.to}`;

type Mem = { rows: Map<string, HandoffObs>; last: Map<string, string> };
const mems = new WeakMap<SqlStorage, Mem>();
const memOf = (sql: SqlStorage): Mem => mems.get(sql) ?? mems.set(sql, { rows: new Map(), last: new Map() }).get(sql)!;

/** 同一行的几份 (内存, VPS, 退化写的表) 合成一份: 落定, 静默以有的为准, 追问只增不减。 */
export const mergeObs = (a: HandoffObs, b: HandoffObs): HandoffObs => ({ ...a, ...b, ...(a.chased || b.chased ? { chased: true } : {}), ...(b.settledAt === undefined && a.settledAt !== undefined ? { settledAt: a.settledAt, end: a.end } : {}), ...(b.quietMs === undefined && a.quietMs !== undefined ? { quietMs: a.quietMs } : {}) });
const mergeAll = (lists: HandoffObs[][]): HandoffObs[] => {
  const by = new Map<string, HandoffObs>();
  for (const o of lists.flat()) by.set(idOf(o), by.has(idOf(o)) ? mergeObs(by.get(idOf(o))!, o) : o);
  return [...by.values()];
};

function remember(sql: SqlStorage, o: HandoffObs): void {
  const m = memOf(sql);
  m.rows.delete(idOf(o));
  m.rows.set(idOf(o), o);
  if (!o.cut && o.to) m.last.set(`${o.room}|${o.to}`, o.topic);
  for (const k of m.rows.keys()) if (m.rows.size > MEM_MAX) m.rows.delete(k);
}

/** 记一行 (core:handoff-log): 先交 VPS, 交不进写表; 同一行再记只更新落定, 静默与追问 (幂等)。 */
export async function obsSave(core: Core, o: HandoffObs): Promise<void> {
  const sql = core.ctx.store.sql;
  remember(sql, o);
  const records = [{ key: rowKey(o), value: o }, ...(!o.cut && o.to ? [{ key: key(LAST, o.room, o.to), value: o.topic }] : []), ...(o.end === "done" && o.settledAt ? [{ key: key(DONE, quantDayOf(o.settledAt), o.topic, o.room, o.seq, o.to), value: o }] : [])];
  const ok = await vpsStore(core, NS_HANDOFF_OBS, { op: "put", records }).then(() => true, () => false);
  if (!ok) sql.exec(PUT, o.room, o.seq, o.to, o.at, o.topic, o.from, o.hop, o.cut ? 1 : 0, o.settledAt ?? null, o.end ?? null, o.quietMs ?? null, o.chased ? 1 : 0);
}

async function list(core: Core, seg: string): Promise<HandoffObs[]> {
  const out: HandoffObs[] = [];
  for (let since = 0; ; ) {
    const page = await vpsStore(core, NS_HANDOFF_OBS, { op: "list", seg, since, limit: PAGE });
    const rows = page.records ?? [];
    out.push(...rows.map((r) => r.value as HandoffObs));
    if (!page.more || !rows.length) return out;
    since = rows.at(-1)!.rev;
  }
}
const listOr = (core: Core, seg: string) => list(core, seg).catch(() => [] as HandoffObs[]);
const daysAround = (t: number) => [quantDayOf(t), quantDayOf(t - QUANT_DAY_MS)];

/** 某条触发消息 (群, seq) 的各行; near 是它大约的时刻 (按天找 VPS 的键)。 */
export async function obsAt(core: Core, room: string, seq: number, near: number): Promise<HandoffObs[]> {
  const sql = core.ctx.store.sql;
  const mem = [...memOf(sql).rows.values()].filter((o) => o.room === room && o.seq === seq);
  const db = sql.exec<Row>(BY_KEY, room, seq).toArray().map(obsOf);
  const vps = mem.length ? [] : (await Promise.all(daysAround(near).map((d) => listOr(core, key(ROW, d, room, seq, ""))))).flat();
  return mergeAll([vps, db, mem]);
}

/** 上一手交给这个接活方的那件事 (机器人接力时接着它)。 */
export async function obsLastTopic(core: Core, room: string, to: string): Promise<string | undefined> {
  const sql = core.ctx.store.sql;
  const hit = memOf(sql).last.get(`${room}|${to}`) ?? sql.exec<{ topic: string }>(LAST_TO, room, to).toArray()[0]?.topic;
  if (hit) return hit;
  const r = await vpsStore(core, NS_HANDOFF_OBS, { op: "get", keys: [key(LAST, room, to)] }).catch(() => ({ records: [] }));
  return (r.records?.[0]?.value as string | undefined) ?? undefined;
}

/** 这件事里 since 之后落定为完成的回合。 */
export async function obsDone(core: Core, topic: string, since: number, now: number): Promise<HandoffObs[]> {
  const sql = core.ctx.store.sql;
  const mem = [...memOf(sql).rows.values()].filter((o) => o.topic === topic && o.end === "done" && (o.settledAt ?? 0) >= since);
  const db = sql.exec<Row>(DONE_IN, topic, since).toArray().map(obsOf);
  const vps = (await Promise.all(daysAround(now).map((d) => listOr(core, key(DONE, d, topic, ""))))).flat().filter((o) => (o.settledAt ?? 0) >= since);
  return mergeAll([vps, db, mem]);
}

/** [from, to) 派出的行: VPS 按天列, 加退化写进表的; VPS 不在时只有表里的, 这时 miss.vps 记 true (无样本原因 #2420 用, 不多读)。 */
export async function obsRange(core: Core, from: number, to: number, miss?: { vps: boolean }): Promise<HandoffObs[]> {
  const days: string[] = [];
  for (let d = Math.floor(from / QUANT_DAY_MS) * QUANT_DAY_MS; d < to; d += QUANT_DAY_MS) days.push(quantDayOf(d));
  const listed = (seg: string) => list(core, seg).catch(() => ((miss && (miss.vps = true)), [] as HandoffObs[]));
  const vps = (await Promise.all(days.map((d) => listed(key(ROW, d, ""))))).flat();
  const db = core.ctx.store.sql.exec<Row>(RANGE, from, to).toArray().map(obsOf);
  return mergeAll([vps, db]).filter((o) => o.at >= from && o.at < to);
}

/** 每天清理: 7 天前的观测行 (表与 VPS 都删, VPS 补删前一天漏的)。 */
export async function obsPrune(core: Core, now: number): Promise<void> {
  core.ctx.store.sql.exec("DELETE FROM handoff_obs WHERE at < ?", now - HANDOFF_OBS_KEEP_MS);
  for (const back of [1, 2]) {
    const day = quantDayOf(now - HANDOFF_OBS_KEEP_MS - back * QUANT_DAY_MS);
    for (const seg of [key(ROW, day, ""), key(DONE, day, "")]) await vpsStore(core, NS_HANDOFF_OBS, { op: "delete", seg }).catch(() => undefined);
  }
}
