import type { Thread, ThreadEntry, ThreadEscalateWhy, ThreadEscalation, ThreadEscClaim } from "@hx-aioa/protocol";

/** 没结的线程 (hub-snap 的 DONE 反面); 建部分索引与查询用同一段原文, 查询规划才认得出能用 ctx_thread_live。 */
export const THREAD_LIVE = "json_extract(body, '$.state') NOT IN ('accepted', 'rejected', 'closed')";
/** 某议题上没结的线程, 新开的在前 (走 ctx_thread_live)。 */
export const LIVE_OF_TOPIC = `SELECT body FROM ctx_thread INDEXED BY ctx_thread_live WHERE topic = ? AND ${THREAD_LIVE} ORDER BY rowid DESC LIMIT ?`;
/** 线程最新几条消息 (按主键倒着读到条数就停)。 */
export const TAIL_OF_THREAD = "SELECT body FROM ctx_thread_msg WHERE thread = ? ORDER BY seq DESC LIMIT ?";

// 协作线程 (#2425) 的存储在 Hub 的库里: 线程一行 (整条 JSON), 每条消息一行 (按线程 seq), 各接收方的送达游标, 升级账本
// 只在开线程, 发消息, 取信箱推进游标与升级时写; 信箱与时间线都按主键或索引读
export function threadSchema(sql: SqlStorage): void {
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_thread (id TEXT PRIMARY KEY, topic INTEGER NOT NULL, body TEXT NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_thread_topic ON ctx_thread (topic)");
  // 没结的线程 (Hub 检测快照只看这些): 部分索引只收状态不是 accepted / rejected / closed 的行, 线程结了 put 改 body 时自动出索引
  sql.exec(`CREATE INDEX IF NOT EXISTS ctx_thread_live ON ctx_thread (topic) WHERE ${THREAD_LIVE}`);
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_thread_msg (thread TEXT NOT NULL, seq INTEGER NOT NULL, sender TEXT NOT NULL, rcpt TEXT NOT NULL, cid TEXT, body TEXT NOT NULL, PRIMARY KEY (thread, seq)) WITHOUT ROWID");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_thread_rcpt ON ctx_thread_msg (rcpt, thread, seq)");
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS ctx_thread_cid ON ctx_thread_msg (thread, sender, cid) WHERE cid IS NOT NULL");
  // 多收件人升级 (#2545) 除第一个收件人外各记一行, 信箱按它并进来; 只有多收件人的升级写
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_thread_cc (rcpt TEXT NOT NULL, thread TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (rcpt, thread, seq)) WITHOUT ROWID");
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_thread_seen (rcpt TEXT NOT NULL, thread TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (rcpt, thread)) WITHOUT ROWID");
  // k 是去重键: 接力超深按触发那条群消息 (hop:<seq>), 线程里的升级按线程与 seq
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_thread_esc (id INTEGER PRIMARY KEY AUTOINCREMENT, k TEXT NOT NULL UNIQUE, why TEXT NOT NULL, at INTEGER NOT NULL, room TEXT NOT NULL, topic INTEGER NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS ctx_thread_esc_topic ON ctx_thread_esc (topic)");
}

type Row = Record<string, SqlStorageValue>;
const rows = (c: SqlStorageCursor<Row>) => c.toArray();
const entryOf = (r: Row): ThreadEntry => JSON.parse(String(r.body)) as ThreadEntry;
type EscBody = { hop: number; shadow: boolean; thread?: string; to?: string; rcpts?: string[]; tseq?: number; claim?: ThreadEscClaim };
const escOf = (r: Row): ThreadEscalation => ({ id: Number(r.id), why: String(r.why) as ThreadEscalateWhy, at: Number(r.at), room: String(r.room), topic: Number(r.topic), seq: Number(r.seq), ...(JSON.parse(String(r.body)) as EscBody) });
const ESC_COLS = "id, why, at, room, topic, seq, body";

export class ThreadStore {
  constructor(private readonly sql: SqlStorage) {}

  get(id: string): Thread | null {
    const r = rows(this.sql.exec("SELECT body FROM ctx_thread WHERE id = ?", id))[0];
    return r ? (JSON.parse(String(r.body)) as Thread) : null;
  }

  ofTopic(topic: number, limit: number): Thread[] {
    return rows(this.sql.exec("SELECT body FROM ctx_thread WHERE topic = ? ORDER BY rowid DESC LIMIT ?", topic, limit)).map((r) => JSON.parse(String(r.body)) as Thread);
  }


  /** 议题上没结的线程, 新开的在前 (Hub 检测快照, 走部分索引 ctx_thread_live: 结了的与不挂议题的 ask 别名一行不读)。 */
  liveOf(topic: number, limit: number): Thread[] {
    return rows(this.sql.exec(LIVE_OF_TOPIC, topic, limit)).map((r) => JSON.parse(String(r.body)) as Thread);
  }

  put(t: Thread): void {
    this.sql.exec("INSERT INTO ctx_thread (id, topic, body) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body", t.id, t.topic, JSON.stringify(t));
  }

  /** 同一发送方同一 cid 已落过的那条 (幂等重发)。 */
  byCid(thread: string, sender: string, cid: string): ThreadEntry | null {
    const r = rows(this.sql.exec("SELECT body FROM ctx_thread_msg WHERE thread = ? AND sender = ? AND cid = ?", thread, sender, cid))[0];
    return r ? entryOf(r) : null;
  }

  /** cc: 多收件人升级除 rcpt 以外的收件人 (#2545), 各自进信箱。 */
  add(e: ThreadEntry, rcpt: string, cc: readonly string[] = []): void {
    this.sql.exec("INSERT INTO ctx_thread_msg (thread, seq, sender, rcpt, cid, body) VALUES (?, ?, ?, ?, ?, ?)", e.thread, e.seq, e.from, rcpt, e.cid ?? null, JSON.stringify(e));
    for (const c of new Set(cc)) if (c !== rcpt) this.sql.exec("INSERT OR IGNORE INTO ctx_thread_cc (rcpt, thread, seq) VALUES (?, ?, ?)", c, e.thread, e.seq);
  }

  /** 落成群消息后补上 ev。 */
  setEv(e: ThreadEntry, ev: number): void {
    this.sql.exec("UPDATE ctx_thread_msg SET body = ? WHERE thread = ? AND seq = ?", JSON.stringify({ ...e, ev }), e.thread, e.seq);
  }

  entries(thread: string, after: number, limit: number): ThreadEntry[] {
    return rows(this.sql.exec("SELECT body FROM ctx_thread_msg WHERE thread = ? AND seq > ? ORDER BY seq LIMIT ?", thread, after, limit)).map(entryOf);
  }

  /** 最新 n 条, 按 seq 升序给 (Hub 检测快照: 读多少行就是 n, 与线程多长无关)。 */
  tail(thread: string, n: number): ThreadEntry[] {
    return rows(this.sql.exec(TAIL_OF_THREAD, thread, n)).map(entryOf).reverse();
  }

  last(thread: string): ThreadEntry | null {
    const r = rows(this.sql.exec("SELECT body FROM ctx_thread_msg WHERE thread = ? ORDER BY seq DESC LIMIT 1", thread))[0];
    return r ? entryOf(r) : null;
  }

  kindAt(thread: string, seq: number): ThreadEntry["kind"] | undefined {
    const r = rows(this.sql.exec("SELECT body FROM ctx_thread_msg WHERE thread = ? AND seq = ?", thread, seq))[0];
    return r ? entryOf(r).kind : undefined;
  }

  /** 发给 rcpt 且过了它送达游标的, 按线程与 seq 排; 多取一条判 more。 */
  pending(rcpt: string, limit: number): ThreadEntry[] {
    const due = (t: string) => `SELECT c.thread, c.seq FROM ${t} c LEFT JOIN ctx_thread_seen s ON s.rcpt = c.rcpt AND s.thread = c.thread WHERE c.rcpt = ? AND c.seq > COALESCE(s.seq, 0)`;
    const q = `SELECT m.body FROM (${due("ctx_thread_msg")} UNION ${due("ctx_thread_cc")}) r JOIN ctx_thread_msg m ON m.thread = r.thread AND m.seq = r.seq ORDER BY r.thread, r.seq LIMIT ?`;
    return rows(this.sql.exec(q, rcpt, rcpt, limit)).map(entryOf);
  }

  /** rcpt 在这条线程的送达游标 (取过信箱或读过到哪条), 没有给 0。 */
  seenAt(rcpt: string, thread: string): number {
    const r = rows(this.sql.exec("SELECT seq FROM ctx_thread_seen WHERE rcpt = ? AND thread = ?", rcpt, thread))[0];
    return r ? Number(r.seq) : 0;
  }

  /** 送达游标只往前走。 */
  seen(rcpt: string, thread: string, seq: number): void {
    this.sql.exec("INSERT INTO ctx_thread_seen (rcpt, thread, seq) VALUES (?, ?, ?) ON CONFLICT (rcpt, thread) DO UPDATE SET seq = MAX(seq, excluded.seq)", rcpt, thread, seq);
  }

  /** 升级账本: 同一原因同一条消息只记一次; 返回新记的那条, 记过的给 null。 */
  escalate(k: string, x: Omit<ThreadEscalation, "id">): ThreadEscalation | null {
    const body = JSON.stringify({ hop: x.hop, shadow: x.shadow, ...(x.thread ? { thread: x.thread } : {}), ...(x.to ? { to: x.to } : {}), ...(x.rcpts?.length ? { rcpts: x.rcpts } : {}), ...(x.tseq ? { tseq: x.tseq } : {}) });
    const r = rows(this.sql.exec("INSERT INTO ctx_thread_esc (k, why, at, room, topic, seq, body) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (k) DO NOTHING RETURNING id", k, x.why, x.at, x.room, x.topic, x.seq, body))[0];
    return r ? { id: Number(r.id), ...x } : null;
  }

  escalations(topic: number, limit: number): ThreadEscalation[] {
    return rows(this.sql.exec(`SELECT ${ESC_COLS} FROM ctx_thread_esc WHERE topic = ? ORDER BY id DESC LIMIT ?`, topic, limit)).map(escOf);
  }

  /** 记接手人 (#2545): 只改这一行的 body。 */
  claim(e: ThreadEscalation, c: ThreadEscClaim): void {
    const r = rows(this.sql.exec("SELECT body FROM ctx_thread_esc WHERE id = ?", e.id))[0];
    if (r) this.sql.exec("UPDATE ctx_thread_esc SET body = ? WHERE id = ?", JSON.stringify({ ...(JSON.parse(String(r.body)) as EscBody), claim: c }), e.id);
  }
}

const stores = new WeakMap<SqlStorage, ThreadStore>();
/** 每个库一份 (Hub 只有一个); 表在 Hub 唤醒的 init 里建 (startup-migrations.ts initSchema)。 */
export const threadStore = (sql: SqlStorage): ThreadStore => {
  let s = stores.get(sql);
  if (!s) stores.set(sql, (s = new ThreadStore(sql)));
  return s;
};
