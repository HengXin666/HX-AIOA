import { CTX_MENTION_PREFIX, HANDOFF_FOLLOW_MS, HANDOFF_FROM_USER, HANDOFF_MSG, HANDOFF_TOPIC, SOURCE_TYPE_USER, bridgeFailKind, ctxMention, ctxTriggered, type CtxGrant, type Envelope, type HandoffDay, type HandoffEnd, type HandoffHit, type HandoffObs, type HandoffTopicDay } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { botIdentity, hopOf, senderUid } from "../bots";
import type { Core } from "../core";
import { groupOf } from "../store";
import { CTX_HOP_MAX } from "./constants";
import { RECEIPT_KEY, type ReceiptState } from "./receipt";
import type { Bridge } from "./store";
import { TURN_KEY } from "./supplement";

// 交接观测 (#2420): 派活, 交接, 断链各记一行, 落定与主人追问回填同一行; 只记不拦, 一行一个 (群, 触发 seq, 接活方), 同转发行留 7 天
export type HandoffPoints = {
  "handoff.observe": { in: { obs: HandoffObs }; out: { obs: HandoffObs | null } };
  "handoff.detect": { in: { day: string; topic: HandoffTopicDay; rows: HandoffObs[] }; out: { hits: HandoffHit[] } };
  "handoff.quant.read": { in: { uid: string; days: number; now: number }; out: { since: number; now: number; days: HandoffDay[]; missing: string[] } };
};

const TABLE = "CREATE TABLE IF NOT EXISTS handoff_obs (room TEXT NOT NULL, seq INTEGER NOT NULL, to_id TEXT NOT NULL, at INTEGER NOT NULL, topic TEXT NOT NULL, from_id TEXT NOT NULL, hop INTEGER NOT NULL, cut INTEGER NOT NULL, settled INTEGER, fin TEXT, quiet INTEGER, chased INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (room, seq, to_id)) WITHOUT ROWID";
// 主人在议题里追问按议题找; 其余都按主键 (群, seq) 前缀
const INDEX = "CREATE INDEX IF NOT EXISTS handoff_obs_topic ON handoff_obs (topic)";
const PUT = `INSERT INTO handoff_obs (room, seq, to_id, at, topic, from_id, hop, cut, settled, fin, quiet, chased) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (room, seq, to_id) DO UPDATE SET settled = excluded.settled, fin = excluded.fin, quiet = excluded.quiet, chased = excluded.chased`;
const COLS = "room, seq, to_id, at, topic, from_id, hop, cut, settled, fin, quiet, chased";
const BY_KEY = `SELECT ${COLS} FROM handoff_obs WHERE room = ? AND seq = ?`;
const LAST_TO = "SELECT topic FROM handoff_obs WHERE room = ? AND to_id = ? ORDER BY seq DESC LIMIT 1";
const DONE_IN = `SELECT ${COLS} FROM handoff_obs WHERE topic = ? AND fin = 'done' AND settled >= ? AND chased = 0`;
export const HANDOFF_OBS_KEEP_MS = 7 * 86_400_000;

type Row = { room: string; seq: number; to_id: string; at: number; topic: string; from_id: string; hop: number; cut: number; settled: number | null; fin: string | null; quiet: number | null; chased: number };
export const obsOf = (r: Row): HandoffObs => ({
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

/** 建表: Hub 的 init 里跑一次 (#1751)。 */
export const handoffObsSchema = (sql: SqlStorage): void => void (sql.exec(TABLE), sql.exec(INDEX));

export const handoffRows = (sql: SqlStorage, from: number, to: number): HandoffObs[] => sql.exec<Row>(`SELECT ${COLS} FROM handoff_obs WHERE at >= ? AND at < ?`, from, to).toArray().map(obsOf);
/** 起记那天: 最早一行观测所在的天, 之前的天不算 0 而算缺; 没有观测给 undefined。 */
export const handoffFrom = (sql: SqlStorage): number | undefined => sql.exec<{ at: number | null }>("SELECT min(at) AS at FROM handoff_obs").one().at ?? undefined;
export const pruneHandoffObs = (sql: SqlStorage, now: number): void => void sql.exec("DELETE FROM handoff_obs WHERE at < ?", now - HANDOFF_OBS_KEEP_MS);

/** core:handoff-log: 同一行再记只更新落定, 静默与追问 (幂等)。 */
function log(sql: SqlStorage, o: HandoffObs): { obs: HandoffObs } {
  sql.exec(PUT, o.room, o.seq, o.to, o.at, o.topic, o.from, o.hop, o.cut ? 1 : 0, o.settledAt ?? null, o.end ?? null, o.quietMs ?? null, o.chased ? 1 : 0);
  return { obs: o };
}

/** 切点 handoff.observe; 出错只记日志, 不影响派活。 */
export async function handoffObserve(core: Core, obs: HandoffObs): Promise<void> {
  const sql = core.ctx.store.sql;
  await aop.run(core, "handoff.observe", { obs }, async (x) => log(sql, x.obs)).catch((e: unknown) => console.warn("交接观测没记上:", e));
}

// 回合开着时的静默 (只在本实例内存): 派出, 每次回帖进展, 落定时取最长一段; 实例换了就不报
const quiet = new WeakMap<SqlStorage, Map<string, { last: number; max: number }>>();
const quietOf = (sql: SqlStorage) => quiet.get(sql) ?? quiet.set(sql, new Map()).get(sql)!;
const qKey = (room: string, seq: number, to: string) => `${room}|${seq}|${to}`;

/** 回合有了新进展 (agent.mention.reply 的每一步): 记下距上次的间隔。 */
export function handoffTick(core: Core, gid: string, room: string, seq: number, now = Date.now()): void {
  const q = quietOf(core.ctx.store.sql).get(qKey(room, seq, ctxMention(gid)));
  if (q) (q.max = Math.max(q.max, now - q.last)), (q.last = now);
}

const rowsAt = (sql: SqlStorage, room: string, seq: number): HandoffObs[] => sql.exec<Row>(BY_KEY, room, seq).toArray().map(obsOf);

/** 引用的那条对应哪一回合: 本身就是触发消息, 或是某回合的卡 / 回执 (去重键 ctx:<令牌>|bridge:<seq> 或 |rcpt:<状态>:<seq>, 并进卡的回执记在 data.rcpt)。 */
async function quoted(core: Core, room: string, seq: number): Promise<HandoffObs[]> {
  const sql = core.ctx.store.sql;
  const direct = rowsAt(sql, room, seq);
  if (direct.length) return direct;
  const ev = await core.store.bySeq(seq);
  const m = ev?.dedupeKey?.match(new RegExp(`^${CTX_MENTION_PREFIX}([^|]+)\\|(?:${TURN_KEY}|${RECEIPT_KEY}\\w+:)(\\d+)$`));
  const at = m ? Number(m[2]) : ev?.kind === "event" ? ev.data.rcpt?.seq : undefined;
  const to = m ? ctxMention(m[1]!) : undefined;
  return at ? rowsAt(sql, room, at).filter((r) => !to || r.to === to) : [];
}

/** 这件事的键: 议题; 引用了一回合的接着它; 机器人接力的接着上一手交给它的那件事; 都没有就是这条消息自己。 */
async function topicOf(core: Core, ev: Envelope, room: string, from: string): Promise<string> {
  if (ev.topic) return `${HANDOFF_TOPIC}${ev.topic}`;
  const ref = ev.reply ? (await quoted(core, room, ev.reply.seq))[0] : undefined;
  if (ref) return ref.topic;
  const prev = botIdentity(ev) ? core.ctx.store.sql.exec<{ topic: string }>(LAST_TO, room, from).toArray()[0] : undefined;
  return prev?.topic ?? `${HANDOFF_MSG}${room}:${ev.seq}`;
}

const fromOf = (core: Core, ev: Envelope): string => botIdentity(ev)?.id ?? `${HANDOFF_FROM_USER}${senderUid(core, ev) ?? ev.source.id}`;

/** 一把令牌听到 @ 它的消息 (service.hear): 送出了 (派活或触发) 记一行; 超过接力深度没触发的记一行断链, 接活方为空。 */
export async function handoffHeard(core: Core, g: CtxGrant, ev: Envelope, sent: boolean, now = Date.now()): Promise<void> {
  const cut = hopOf(ev) > CTX_HOP_MAX;
  const room = groupOf(ev);
  if (!room || ev.deleted || !ctxTriggered(ev, g.id) || (!cut && !sent)) return;
  try {
    const from = fromOf(core, ev);
    const to = cut ? "" : ctxMention(g.id);
    const obs: HandoffObs = { at: now, room, seq: ev.seq, topic: await topicOf(core, ev, room, from), from, to, hop: hopOf(ev) + 1, cut };
    if (!cut) quietOf(core.ctx.store.sql).set(qKey(room, ev.seq, to), { last: now, max: 0 });
    await handoffObserve(core, obs);
  } catch (e) {
    console.warn("交接观测没记上:", e);
  }
}

/** 回合落定 (receipt.turnSettled): 回填结局与回合内最长静默; 没有观测行的 (上线前派出的) 不补。 */
export async function handoffSettled(core: Core, b: Pick<Bridge, "gid" | "room" | "seq">, state: ReceiptState, reason: string, now = Date.now()): Promise<void> {
  const to = ctxMention(b.gid);
  const row = rowsAt(core.ctx.store.sql, b.room, b.seq).find((r) => r.to === to);
  if (!row) return;
  const qs = quietOf(core.ctx.store.sql);
  const q = qs.get(qKey(b.room, b.seq, to));
  qs.delete(qKey(b.room, b.seq, to));
  const end: HandoffEnd = state === "done" ? "done" : bridgeFailKind(reason) === "timeout" ? "timeout" : "failed";
  await handoffObserve(core, { ...row, settledAt: now, end, ...(q ? { quietMs: Math.max(q.max, now - q.last) } : {}) });
}

/** 主人的消息 (每条落库的都过, 只有主人在议题里说话或引用时才读库): 24 小时内落定为完成的同一件事记被追问。 */
export async function handoffChase(core: Core, ev: Envelope, now = Date.now()): Promise<void> {
  const room = groupOf(ev);
  if (!room || ev.deleted || ev.source.type !== SOURCE_TYPE_USER || (!ev.topic && !ev.reply) || senderUid(core, ev) !== core.users.ownerId()) return;
  try {
    const sql = core.ctx.store.sql;
    const since = now - HANDOFF_FOLLOW_MS;
    const byTopic = ev.topic ? sql.exec<Row>(DONE_IN, `${HANDOFF_TOPIC}${ev.topic}`, since).toArray().map(obsOf) : [];
    const byRef = ev.reply ? (await quoted(core, room, ev.reply.seq)).filter((r) => r.end === "done" && (r.settledAt ?? 0) >= since && !r.chased) : [];
    const seen = new Set<string>();
    for (const r of [...byTopic, ...byRef]) {
      const k = qKey(r.room, r.seq, r.to);
      if (seen.has(k) || r.seq === ev.seq) continue;
      seen.add(k);
      await handoffObserve(core, { ...r, chased: true });
    }
  } catch (e) {
    console.warn("交接追问没记上:", e);
  }
}
