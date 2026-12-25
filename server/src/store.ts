import { evCursor, type Envelope, type Kind } from "@hx-aioa/protocol";
import { CID_BACKFILL, DEVICE_PREFIX, MEMO_GROUP, USER_SOURCE_PREFIX } from "./constants";
import { textToEventData } from "./event-text";
import { ensureColumns, hasTable } from "./schema";
import type { StatOld, TopicStore } from "./topic/store";

type Row = { seq: number; body: string };

const COLS = "seq, body";
const META_FLOOR = "floor";
// 后加的列; grp 与 gone 一起补 (回填见 addColumns)
const EV_COLUMNS = [["grp", "TEXT"], ["gone", "INTEGER"], ["cid", "TEXT"], ["topic", "INTEGER"], ["rev", "INTEGER"]] as const;
// 群流 (#830): 发进议题的消息 (topic 列非空) 不算; 议题卡与结论是群消息, 只在 data.topic 里带议题, topic 列为空
const STREAM_ONLY = " AND topic IS NULL";
// 只要群流时钉住 ev_stream (#1043): 议题消息多的群里, 巡群与触发前文不再把议题行读一遍再丢掉
const evOf = (groupOnly: boolean) => (groupOnly ? "ev INDEXED BY ev_stream" : "ev");
// 整群 = 群流 (ev_stream) + 议题行 (ev_grp_topic), 两个部分索引不相交 (#1462): 普通群消息只写一个 (grp, seq) 索引; 混合读两路按 seq 归并, LIMIT 惰性停
const GRP_TOPIC_INDEX = "CREATE INDEX IF NOT EXISTS ev_grp_topic ON ev (grp, seq) WHERE grp IS NOT NULL AND topic IS NOT NULL";
const bothRoutes = (cols: string, where: string, desc = false) =>
  `SELECT ${cols} FROM ev INDEXED BY ev_stream WHERE grp = ?1 AND topic IS NULL${where} UNION ALL SELECT ${cols} FROM ev INDEXED BY ev_grp_topic WHERE grp = ?1 AND topic IS NOT NULL${where} ORDER BY seq${desc ? " DESC" : ""}`;
// ?kind 翻页: 消息都是 event, 按主键顺序翻就够; 只给少见的 metric/task/report 建部分索引, 每条消息少写一个索引行。查询带上同一句条件 SQLite 才认这个部分索引
const RARE_KIND = "kind <> 'event'";
const UNREAD = " AND gone IS NULL AND COALESCE(json_extract(body, '$.by'), '') <> ?4";
const kindOnly = (kind: Kind) => (kind === "event" ? "" : ` AND ${RARE_KIND}`);
// 原地落定过的行 (#1463): 查询带上同一句条件 SQLite 才认 ev_rev 这个部分索引
const HAS_REV = "rev IS NOT NULL";
const COLS_REV = "seq, body, rev";
type RevRow = Row & { rev: number | null };
// 只在一次性回填旧行时用; 新行在写入时用 groupOf 算好存进 grp 列
const GROUP_KEY = `COALESCE(NULLIF(json_extract(body, '$.channel'), ''), CASE WHEN json_extract(body, '$.source.id') LIKE '${DEVICE_PREFIX}%' THEN '${MEMO_GROUP}' ELSE COALESCE(NULLIF(json_extract(body, '$.source.name'), ''), json_extract(body, '$.source.id')) END)`;

// 议题参与者 (#830): 人按账号, 机器人与别的来源按来源 id
const WHO = "COALESCE(json_extract(body, '$.by'), json_extract(body, '$.source.id'))";
export type TopicStatRow = { topic: number | null; who: string; name: string | null; type: string | null; n: number; last: number; first: number; mine: number | null };

// 收件箱: 每条事件一行; 覆盖更新 = 删旧行 + 插新行 (id 不变, seq 变新), 便于客户端按 since 补拉
// 回合卡落定例外 (#1463): 原地改, seq 不变 (不挪位, 引用不断), 从 ev 的自增序列另取一个号记进 rev; 增量读并上 rev > 游标, 游标按 evCursor = max(seq, rev)
// ev 尾巴快照 (#1389): 内存 tail 随实例回收就没了, 冷唤醒的入库合并 (300 行) 与总览 (1000 行) 都要整段重读;
// 快照放边缘缓存 (Cache API, 不占 DO 行写), 冷唤醒只读 MAX(seq) 与快照之后的增量。启动迁移改了 ev 旧行时把版本加一
const TAIL_V = 1;
export type TailSnap = { v: number; head: number; cap: number; rows: Envelope[] };
export type TailEdge = { get(): Promise<TailSnap | null>; put(snap: TailSnap): Promise<void>; drop(): Promise<void> };

export class EventStore {
  // 最近事件的内存尾巴 (升序): 规则合并, 总览每次都要看最近几百条, 唤醒后只读一次库, 之后随写入更新
  private tail: Envelope[] | null = null;
  private tailCap = 0;
  // 快照的写回与删除排成一队, 先后不乱; saving: 队里已有一次写回, 它执行时取当时的 tail
  private edgeQ: Promise<void> = Promise.resolve();
  private saving = false;
  // 进行中的卡 (#1043 #1350): 没落库的最新版 (seq 仍是库里那版的), 按 id; 单条与补拉 (since, 群页, tail) 的读都先盖上 held
  private readonly held = new Map<string, Envelope>();
  // 本实例落过库的进行中卡 (#1350): 不在这里的是休眠前开的, 中间版可能已随内存丢了
  private readonly mine = new Set<string>();
  durable = 0; // durable 原地落库的次数 (#1350): 单测与计量分开数
  topicStat: TopicStore | null = null; // 议题汇总表 (#1435), Hub 接上

  constructor(
    private readonly sql: SqlStorage,
    tx: (fn: () => void) => void,
    private readonly edge: TailEdge | null = null,
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS ev (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      ts INTEGER NOT NULL,
      kind TEXT NOT NULL,
      dedupe TEXT,
      body TEXT NOT NULL
    )`);
    sql.exec("CREATE TABLE IF NOT EXISTS ev_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS ev_dedupe ON ev (dedupe) WHERE dedupe IS NOT NULL");
    tx(() => this.addColumns());
    if (hasTable(sql, "msg")) {
      tx(() => this.migrateLegacy());
    }
  }

  // grp: 所属群, 指标为空; gone: 墓碑时间。都有索引, 按群翻页和清墓碑不再全表扫描
  private addColumns(): void {
    const added = ensureColumns(this.sql, "ev", EV_COLUMNS);
    if (added.has("grp")) {
      this.sql.exec(`UPDATE ev SET grp = CASE WHEN kind = 'metric' THEN NULL ELSE ${GROUP_KEY} END, gone = json_extract(body, '$.deleted.at')`);
    }
    // cid: 发送超时重发的去重键 (#330), 只有人发的聊天消息有; 旧库补列时回填最近 CID_BACKFILL 条, 窗口外的不再会被重发
    if (added.has("cid")) {
      this.sql.exec("UPDATE ev SET cid = json_extract(body, '$.cid') WHERE seq > (SELECT COALESCE(MAX(seq), 0) FROM ev) - ? AND json_extract(body, '$.cid') IS NOT NULL", CID_BACKFILL);
    }
    // topic: 议题里的消息 (#830); 旧行都不在议题里, 不用回填, 索引只在补列时建一次
    if (added.has("topic")) {
      this.sql.exec("CREATE INDEX IF NOT EXISTS ev_topic ON ev (topic, seq) WHERE topic IS NOT NULL");
    }
    // rev (#1463): 原地落定的版本号; 旧行都没有, 不回填; 部分索引只在补列这一次建 (扫一遍 ev, 写 1 行), 之后唤醒不再碰
    if (added.has("rev")) {
      this.sql.exec(`CREATE INDEX IF NOT EXISTS ev_rev ON ev (rev) WHERE ${HAS_REV}`);
    }
    this.sql.exec("CREATE INDEX IF NOT EXISTS ev_cid ON ev (cid) WHERE cid IS NOT NULL");
    this.sql.exec("CREATE INDEX IF NOT EXISTS ev_gone ON ev (gone) WHERE gone IS NOT NULL");
    this.sql.exec("DROP INDEX IF EXISTS ev_kind");
    this.sql.exec(`CREATE INDEX IF NOT EXISTS ev_kind_rare ON ev (kind, seq) WHERE ${RARE_KIND}`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS ev_stream ON ev (grp, seq) WHERE grp IS NOT NULL AND topic IS NULL");
    // 旧库: 同一事务先建议题行索引再删整群 ev_grp (#1462), 只迁一次
    this.sql.exec(GRP_TOPIC_INDEX);
    this.sql.exec("DROP INDEX IF EXISTS ev_grp");
  }

  // 一次性把旧 msg 表并入 ev, 保留原 seq, 旧客户端补拉不断档
  private migrateLegacy(): void {
    const rows = this.sql.exec<{ seq: number; ts: number; src: string; cid: string | null; body: string }>("SELECT seq, ts, src, cid, body FROM msg ORDER BY seq").toArray();
    for (const r of rows) {
      const ev: Envelope = {
        id: `m_${r.seq}`,
        seq: r.seq,
        ts: r.ts,
        kind: "event",
        source: { id: r.src, name: r.src },
        priority: "happening",
        data: textToEventData(msgBodyText(r.body)),
      };
      if (r.cid) ev.cid = r.cid;
      this.sql.exec("INSERT INTO ev (seq, id, ts, kind, dedupe, body, grp) VALUES (?, ?, ?, ?, NULL, ?, ?)", r.seq, ev.id, ev.ts, ev.kind, strip(ev), groupOf(ev));
    }
    this.sql.exec("DROP TABLE msg");
  }

  static dedupeOf(ev: Pick<Envelope, "source" | "dedupeKey">): string | null {
    return ev.dedupeKey ? `${ev.source.id}|${ev.dedupeKey}` : null;
  }

  /**
   * 进行中的卡走一步 (#1043 #1350): 上一版与这一版都是 going, 群与议题没变就不写库, 记下并返回带库里那版 seq 的实时帧 (客户端按 id 原地替换);
   * 只有开张与落定写库, 休眠丢了内存时库里是开张那版; 否则返回 null, 照常 put。
   * hxoa 进度卡 (data.progress, #1424) 同理: 状态与 PR 都没变且没收卡就只发实时帧, 群里历史只留状态变化的版本; 休眠后库里是上一次状态变化那版, 下一次心跳补齐。
   */
  hold(ev: Envelope, prev: Envelope | null): Envelope | null {
    if (!prev || prev.id !== ev.id || prev.deleted || ev.deleted || groupOf(prev) !== groupOf(ev) || prev.topic !== ev.topic) return null;
    // 回合卡只有动态开张的卡接上第一段正文 (#1350 主人定) 照开张落库换新序号并推送, 实时看得到比省这一次写重要
    if (!progressHolds(prev, ev) && (cardState(prev) !== "going" || cardState(ev) !== "going" || (!cardParts(prev) && cardParts(ev)))) return null;
    const live = { ...ev, seq: prev.seq };
    this.held.set(ev.id, live);
    return live;
  }

  /** 这张卡还在进行中却不是本实例开的或落过的 (#1350): 休眠前停在内存里的中间版可能丢了, 落定前要从源头重建。 */
  lost(id: string): boolean {
    return !this.mine.has(id);
  }

  private fresh(ev: Envelope | null): Envelope | null {
    return ev ? (this.held.get(ev.id) ?? ev) : null;
  }

  // 列表读盖上内存里的进行中版 (#1350): seq 不变, 顺序不变
  private over(list: Envelope[]): Envelope[] {
    return this.held.size ? list.map((e) => this.held.get(e.id) ?? e) : list;
  }

  put(input: Envelope, now = Date.now()): Envelope {
    // 换新 seq 的覆盖不再带原地落定的版本号 (#1463)
    const ev = input.rev === undefined ? input : ({ ...input, rev: undefined } as Envelope);
    this.held.delete(ev.id);
    if (cardState(ev) === "going") this.mine.add(ev.id);
    else this.mine.delete(ev.id);
    const old = this.sql.exec<StatOld>(`DELETE FROM ev WHERE id = ? RETURNING seq, ts, topic, gone, ${WHO} AS who, json_extract(body, '$.mentions') AS ments`, ev.id).toArray();
    const row = this.sql
      .exec<{ seq: number }>(
        "INSERT INTO ev (id, ts, kind, dedupe, body, grp, gone, cid, topic) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq",
        ev.id,
        ev.ts,
        ev.kind,
        EventStore.dedupeOf(ev),
        strip(ev),
        groupOf(ev),
        ev.deleted?.at ?? null,
        ev.cid ?? null,
        ev.topic ?? null,
      )
      .one();
    const saved = { ...ev, seq: row.seq };
    this.topicStat?.statMove(old[0], saved);
    if (this.tail) {
      const next = this.tail.filter((x) => x.id !== ev.id);
      next.push(saved);
      if (next.length > this.tailCap) next.shift();
      this.tail = next;
    }
    return saved;
  }

  // 进行中的卡中间版原地落库 (#1342): 只给显式要持久的一步 (durable, #1350 没有源头可重建的本地回帖加内容); 库里这行还是 going 且群, 议题, 去重键, cid 都没变时只改正文与 ts,
  // 不删不插, 1 行写, seq 不变。库里已不是 going (落定, 撤回, 换群) 回 null, 调用方照常 put。
  rewriteGoing(ev: Envelope): Envelope | null {
    if (cardState(ev) !== "going") return null;
    const hit = this.sql
      .exec<{ seq: number; topic: number | null }>(
        `UPDATE ev SET body = ?, ts = ? WHERE id = ? AND grp IS ? AND topic IS ? AND dedupe IS ? AND cid IS ? AND gone IS NULL AND json_extract(body, '$.data.card.state') = 'going' RETURNING seq, topic`,
        strip(ev),
        ev.ts,
        ev.id,
        groupOf(ev),
        ev.topic ?? null,
        EventStore.dedupeOf(ev),
        ev.cid ?? null,
      )
      .toArray();
    if (!hit.length) return null;
    const saved = { ...ev, seq: hit[0]!.seq };
    this.held.delete(ev.id);
    this.mine.add(ev.id);
    this.durable += 1;
    if (hit[0]!.topic != null) this.topicStat?.mentionAdd(hit[0]!.topic, ev, saved.seq);
    if (this.tail) this.tail = this.tail.map((x) => (x.seq === saved.seq ? saved : x));
    this.inPlace();
    return saved;
  }

  /**
   * 回合卡落定原地写 (#1463): 库里这行还是 going, 没撤回, 群, 议题, 去重键, cid 都没变时, 一条 UPDATE 换正文并记 rev (从 ev 的自增序列取下一个号),
   * 命中再把序列推到这个号; seq 与列 ts 不变 (位置与引用不动, 正文里的 ts 是落定时间)。行写: ev 1 + ev_rev 1 + sqlite_sequence 1。
   * 没命中 (撤回, 清群, 已落定, 换了群或议题) 返回 null, 调用方丢弃, 不退回 put (退回会以新 seq 复活)。
   */
  settleInPlace(input: Envelope): Envelope | null {
    const ev = input;
    if (cardState(ev) === "going") return null;
    const next = this.sql.exec<{ n: number }>("SELECT seq + 1 AS n FROM sqlite_sequence WHERE name = 'ev'").toArray()[0]?.n;
    if (!next) return null;
    const saved = { ...ev, rev: next } as Envelope;
    const hit = this.sql
      .exec<{ seq: number }>(
        `UPDATE ev SET body = ?, rev = ? WHERE id = ? AND grp IS ? AND topic IS ? AND dedupe IS ? AND cid IS ? AND gone IS NULL AND json_extract(body, '$.data.card.state') = 'going' RETURNING seq`,
        strip(saved),
        next,
        ev.id,
        groupOf(ev),
        ev.topic ?? null,
        EventStore.dedupeOf(ev),
        ev.cid ?? null,
      )
      .toArray();
    this.held.delete(ev.id);
    this.mine.delete(ev.id);
    if (!hit.length) return null;
    this.sql.exec("UPDATE sqlite_sequence SET seq = ? WHERE name = 'ev' AND seq < ?", next, next);
    const out = { ...saved, seq: hit[0]!.seq } as Envelope;
    if (this.tail) this.tail = this.tail.map((x) => (x.id === out.id ? out : x));
    this.inPlace();
    return out;
  }

  /** 原地改正文, seq 与索引列不变 (表情反应 #999 用); 没这行回 false。 */
  rewrite(ev: Envelope): boolean {
    const n = this.sql.exec("UPDATE ev SET body = ? WHERE seq = ? RETURNING seq", strip(ev), ev.seq).toArray().length;
    if (n && this.tail) this.tail = this.tail.map((x) => (x.seq === ev.seq ? ev : x));
    if (n && this.held.has(ev.id)) this.held.set(ev.id, ev);
    if (n) this.inPlace();
    return n > 0;
  }

  get(id: string): Envelope | null {
    return this.fresh(first(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE id = ?`, id).toArray()));
  }

  // 某个群 (channel) 的消息, 给 Agent 读群用; 指标不算消息; groupOnly 只要群流 (不含发进议题的)
  inChannel(channel: string, since: number, limit: number, groupOnly = false): Envelope[] {
    const q = groupOnly ? `SELECT ${COLS} FROM ${evOf(true)} WHERE grp = ? AND seq > ?${STREAM_ONLY} ORDER BY seq LIMIT ?` : `${bothRoutes(COLS, " AND seq > ?2")} LIMIT ?3`;
    return this.over(this.sql
      .exec<Row>(q, channel, since, limit)
      .toArray()
      .map(parse));
  }

  // 按游标增量读一个群 (#1463): seq 之后的新行并上原地落定过 (rev 在游标之后) 的旧行, 按 evCursor 排; inChannel 仍是纯 seq 区间 (取窗口, 取前后文用)
  inChannelSince(channel: string, cursor: number, limit: number, groupOnly = false): Envelope[] {
    const b = this.revSince(cursor, limit, ` AND grp = ?${groupOnly ? STREAM_ONLY : ""}`, channel);
    return this.over(mergeCursor(this.inChannel(channel, cursor, limit, groupOnly), b, limit));
  }

  // rev 在游标之后且 seq 不在之后的 (seq 之后的已在主查询里), 走 ev_rev
  private revSince(since: number, limit: number, more = "", ...binds: unknown[]): RevPage {
    const rows = this.sql.exec<RevRow>(`SELECT ${COLS_REV} FROM ev INDEXED BY ev_rev WHERE ${HAS_REV} AND rev > ? AND seq <= ?${more} ORDER BY rev LIMIT ?`, since, since, ...binds, limit).toArray();
    return { rows: rows.map(parse), full: rows.length >= limit };
  }

  // 某来源在群里最后一条的 seq (云 Agent 游标初始化用); 倒着找到第一条就停, MAX() 会把整群读一遍
  lastBy(grp: string, sourceId: string): number | null {
    // LIMIT -1 挡住条件下推: 两路归并后倒着找到第一条就停 (#1462)
    return this.sql.exec<{ seq: number }>(`SELECT seq FROM (${bothRoutes("seq, body", "", true)} LIMIT -1) WHERE json_extract(body, '$.source.id') = ?2 LIMIT 1`, grp, sourceId).toArray()[0]?.seq ?? null;
  }

  lastBefore(grp: string, ts: number): number | null {
    return this.sql.exec<{ seq: number }>(`SELECT seq FROM (${bothRoutes("seq, ts", "", true)} LIMIT -1) WHERE ts < ?2 LIMIT 1`, grp, ts).toArray()[0]?.seq ?? null;
  }

  // 议题里 before 之前的一页 (升序), 走 ev_topic 索引
  topicBefore(topic: number, before: number, limit: number): Envelope[] {
    return this.over(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE topic = ? AND seq < ? ORDER BY seq DESC LIMIT ?`, topic, before, limit).toArray().map(parse).reverse());
  }

  // 清空一个群 seq < before 的消息 (指标不算), 返回删掉的条数
  clearGroup(key: string, before: number): number {
    this.tail = null;
    // 内存里的进行中版跟着清 (#1463): 清掉的卡落定时不再盖回读里
    for (const [id, e] of this.held) if (groupOf(e) === key && e.seq < before) this.held.delete(id);
    this.dropEdge();
    const route = (topic: string) => this.sql.exec(`DELETE FROM ev WHERE grp = ? AND seq < ? AND topic ${topic}`, key, before).rowsWritten;
    return route("IS NULL") + route("IS NOT NULL");
  }

  // 群里 before 之前的一页 (升序), 客户端本地翻到头后向云端要更早的; groupOnly 同 inChannel
  groupBefore(key: string, before: number, limit: number, groupOnly = false): Envelope[] {
    const q = groupOnly ? `SELECT ${COLS} FROM ${evOf(true)} WHERE grp = ? AND seq < ?${STREAM_ONLY} ORDER BY seq DESC LIMIT ?` : `${bothRoutes(COLS, " AND seq < ?2", true)} LIMIT ?3`;
    return this.over(this.sql
      .exec<Row>(q, key, before, limit)
      .toArray()
      .map(parse)
      .reverse());
  }

  // 群里 after < seq < before 之间不是 me 发的, 没撤回的消息条数, 最多数到 cap; groupOnly 同 inChannel
  unreadBetween(key: string, after: number, before: number, me: string, cap: number, groupOnly = false): number {
    return this.sql
      .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM (${groupOnly ? `SELECT 1 FROM ${evOf(true)} WHERE grp = ?1 AND seq > ?2 AND seq < ?3${STREAM_ONLY}${UNREAD}` : bothRoutes("seq", ` AND seq > ?2 AND seq < ?3${UNREAD}`)} LIMIT ?5)`, key, after, before, me, cap)
      .one().n;
  }

  // 清掉过期墓碑; floor 记下被清掉的最大 seq, since 早于它的设备需要整体重拉
  pruneTombstones(cutoff: number): number {
    const r = this.sql.exec<{ m: number | null }>("SELECT MAX(seq) AS m FROM ev WHERE gone < ?", cutoff).one();
    if (!r.m) return 0;
    const n = this.sql.exec("DELETE FROM ev WHERE gone < ?", cutoff).rowsWritten;
    this.tail = null;
    this.dropEdge();
    this.sql.exec("INSERT INTO ev_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = MAX(v, excluded.v)", META_FLOOR, r.m);
    return n;
  }

  floor(): number {
    return this.sql.exec<{ v: number }>("SELECT v FROM ev_meta WHERE k = ?", META_FLOOR).toArray()[0]?.v ?? 0;
  }

  bySeq(seq: number): Envelope | null {
    return this.fresh(first(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq = ?`, seq).toArray()));
  }

  /** 按 seq 批量取 (合并转发详情), 升序; 不存在的不返回。 */
  bySeqs(seqs: number[]): Envelope[] {
    if (!seqs.length) return [];
    const marks = seqs.map(() => "?").join(", ");
    return this.over(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq IN (${marks}) ORDER BY seq`, ...seqs).toArray().map(parse));
  }

  /** 按 cid 找 ts 不早于 since 的消息 (走 ev_cid 索引, 通常 0 或 1 行), 发送重发去重用。 */
  byCid(cid: string, since: number): Envelope[] {
    return this.over(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE cid = ? AND ts >= ?`, cid, since).toArray().map(parse));
  }

  byDedupe(key: string): Envelope | null {
    return this.fresh(first(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE dedupe = ? ORDER BY seq DESC LIMIT 1`, key).toArray()));
  }

  // 去重键以 prefix 开头的全部 (走 dedupe 索引的范围扫描)
  byDedupePrefix(prefix: string): Envelope[] {
    return this.over(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE dedupe >= ? AND dedupe < ? ORDER BY seq`, prefix, `${prefix}\uffff`).toArray().map(parse));
  }

  since(seq: number, limit: number, kind?: Kind): Envelope[] {
    const rows = kind
      ? this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq > ? AND kind = ?${kindOnly(kind)} ORDER BY seq LIMIT ?`, seq, kind, limit)
      : this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq > ? ORDER BY seq LIMIT ?`, seq, limit);
    const b = kind ? this.revSince(seq, limit, " AND kind = ?", kind) : this.revSince(seq, limit);
    return this.over(mergeCursor(rows.toArray().map(parse), b, limit));
  }

  // 几个群 seq 之后的, 按 seq 升序最多 limit 条: 逐群走 (grp, seq) 再合并 (#1043), 一条 IN 查询会按主键扫全库增量或整群排序
  sinceIn(grps: string[], seq: number, limit: number): Envelope[] {
    const all = [...new Set(grps)].flatMap((g) => this.inChannelSince(g, seq, limit));
    return all.sort((a, b) => evCursor(a) - evCursor(b)).slice(0, limit);
  }

  recentIn(grps: string[], n: number): Envelope[] {
    const all = [...new Set(grps)].flatMap((g) => this.groupBefore(g, Number.MAX_SAFE_INTEGER, n));
    return all.sort((a, b) => a.seq - b.seq).slice(-n);
  }

  before(seq: number, limit: number, kind: Kind): Envelope[] {
    return this.over(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq < ? AND kind = ?${kindOnly(kind)} ORDER BY seq DESC LIMIT ?`, seq, kind, limit).toArray().map(parse));
  }

  // 最近 n 条 (按 seq 升序), 供聚合与根因判断
  recent(n: number): Envelope[] {
    if (!this.tail || n > this.tailCap) {
      this.tail = this.sql.exec<Row>(`SELECT ${COLS} FROM ev ORDER BY seq DESC LIMIT ?`, n).toArray().map(parse).reverse();
      this.tailCap = n;
      this.saveEdge();
    }
    return this.over(this.tail.slice(-n));
  }

  /**
   * 同 recent(n), 冷实例先从边缘快照接上 tail (#1389), 不再整段读库: 读 MAX(seq) 1 行, 再读快照之后的新行 (最多 cap 条, 取最新的),
   * 按 id 合并 (覆盖 put 是同 id 删旧插新)。没有快照, 版本不对, 容量不够或库里 head 比快照还小就什么也不做, recent 照旧整段读。
   */
  async latest(n: number): Promise<Envelope[]> {
    await this.warm(n);
    return this.recent(n);
  }

  private async warm(n: number): Promise<void> {
    if (!this.edge || (this.tail && n <= this.tailCap)) return;
    const snap = await this.edge.get().catch(() => null);
    if (this.tail && n <= this.tailCap) return;
    if (!snap || snap.v !== TAIL_V || snap.cap < n) return;
    const head = this.maxSeq();
    if (head < snap.head) return this.dropEdge();
    const add = head > snap.head ? this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq > ? ORDER BY seq DESC LIMIT ?`, snap.head, snap.cap).toArray().map(parse).reverse() : [];
    const ids = new Set(add.map((x) => x.id));
    this.tail = [...snap.rows.filter((x) => !ids.has(x.id)), ...add].slice(-snap.cap);
    this.tailCap = snap.cap;
    if (add.length) this.saveEdge();
  }

  /** 快照的写回与删除都做完 (单测与收尾用)。 */
  edgeIdle(): Promise<void> {
    return this.edgeQ;
  }

  // 原地改了某行 (seq 不变, 增量补不到): tail 在内存就写回快照, 不在就删快照
  private inPlace(): void {
    if (this.tail) this.saveEdge();
    else this.dropEdge();
  }

  private saveEdge(): void {
    const edge = this.edge;
    if (!edge || this.saving) return;
    this.saving = true;
    this.edgeQ = this.edgeQ.then(async () => {
      this.saving = false;
      const rows = this.tail;
      if (!rows) return;
      await edge.put({ v: TAIL_V, head: rows[rows.length - 1]?.seq ?? 0, cap: this.tailCap, rows }).catch(() => undefined);
    });
  }

  private dropEdge(): void {
    const edge = this.edge;
    if (edge) this.edgeQ = this.edgeQ.then(() => edge.drop().catch(() => undefined));
  }

  // 库里最大的 seq (尾巴快照接续用, 不管 rev)
  private maxSeq(): number {
    return this.sql.exec<{ head: number | null }>("SELECT MAX(seq) AS head FROM ev").one().head ?? 0;
  }

  // 游标的头 (#1463): 原地落定的 rev 可能比最大 seq 还大, 一并算 (走 ev_rev 取最大, 1 行读)
  head(): number {
    const rev = this.sql.exec<{ m: number | null }>(`SELECT MAX(rev) AS m FROM ev INDEXED BY ev_rev WHERE ${HAS_REV}`).one().m ?? 0;
    return Math.max(this.maxSeq(), rev);
  }
}

/** 事件所属的群: 有 channel 用 channel, 人自己发的 (旧: 设备 id, 新: user:) 进备忘, 否则按来源; 指标不属于任何群。 */
export function groupOf(ev: Envelope): string | null {
  if (ev.kind === "metric") return null;
  if (ev.channel) return ev.channel;
  if (ev.source.id.startsWith(DEVICE_PREFIX) || ev.source.id.startsWith(USER_SOURCE_PREFIX)) return MEMO_GROUP;
  return ev.source.name || ev.source.id;
}

function cardState(ev: Envelope): unknown {
  return ev.kind === "event" ? (ev.data as { card?: { state?: unknown } }).card?.state : undefined;
}

// 进度卡的中间版 (#1424): 前后都是 data.progress, 状态相同且不是 done, PR 没变 (开 PR 填链接要落库)
function progressHolds(prev: Envelope, ev: Envelope): boolean {
  const [a, b] = [prev, ev].map((e) => (e.kind === "event" ? (e.data as { progress?: { state?: unknown; pr?: unknown } }).progress : undefined));
  return !!a && !!b && a.state === b.state && b.state !== "done" && JSON.stringify(a.pr ?? null) === JSON.stringify(b.pr ?? null);
}

function cardParts(ev: Envelope): number {
  const parts = ev.kind === "event" ? (ev.data as { card?: { parts?: unknown } }).card?.parts : undefined;
  return Array.isArray(parts) ? parts.length : 0;
}

type RevPage = { rows: Envelope[]; full: boolean };

/**
 * 两路增量合成一页 (#1463): main 是 seq 之后的 (按 seq, 最多 limit), rev 是原地落定过的旧行 (按 rev)。按 evCursor 排序;
 * 哪一路取满了, 游标超过它末项的就可能漏了中间的, 截掉, 下一页再取。
 */
export function mergeCursor(main: Envelope[], rev: RevPage, limit: number): Envelope[] {
  if (!rev.rows.length) return main;
  let cut = Number.MAX_SAFE_INTEGER;
  if (main.length >= limit) cut = Math.min(cut, main.at(-1)!.seq);
  if (rev.full) cut = Math.min(cut, evCursor(rev.rows.at(-1)!));
  const ids = new Set(main.map((e) => e.id));
  const all = [...main, ...rev.rows.filter((e) => !ids.has(e.id))].sort((a, b) => evCursor(a) - evCursor(b));
  return all.filter((e) => evCursor(e) <= cut).slice(0, limit);
}

function strip(ev: Envelope): string {
  const { seq: _seq, ...rest } = ev;
  return JSON.stringify(rest);
}

function parse(row: Row): Envelope {
  return { ...(JSON.parse(row.body) as Envelope), seq: row.seq };
}

function first(rows: Row[]): Envelope | null {
  const r = rows[0];
  return r ? parse(r) : null;
}

// 旧 msg 表的 body 是 {kind:"text",text} JSON, 别的原样当文本
function msgBodyText(raw: string): string {
  try {
    const b = JSON.parse(raw) as { kind?: string; text?: unknown };
    return b.kind === "text" && typeof b.text === "string" ? b.text : raw;
  } catch {
    return raw;
  }
}

// 边缘缓存实现 (#1389): 同 cf-cache.ts, Cache API 跨实例回收还在, 不占 DO 行写; 按 Hub 实例分键, 子号各一份; node 单测里没有 caches
const TAIL_HOST = "https://ev-tail.aioa.internal/";
export function tailEdge(instance: string): TailEdge | null {
  if (typeof caches === "undefined") return null;
  const c = (caches as unknown as { default: Cache }).default;
  const url = TAIL_HOST + encodeURIComponent(instance);
  return {
    get: async () => ((await c.match(url))?.json() ?? null) as Promise<TailSnap | null>,
    put: async (snap) => void (await c.put(url, new Response(JSON.stringify(snap), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } }))),
    drop: async () => void (await c.delete(url)),
  };
}
