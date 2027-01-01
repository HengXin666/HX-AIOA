import { evCursor, type Envelope, type Kind } from "@hx-aioa/protocol";
import { CardOverlay, GRP_REV_INDEX, insertEv, maxRev, mergeCursor, REV_INDEX, RevLog, revRows, revRowsIn, ScanRuns, settleRow, LateSettles, type RevPage, tailAt, tailBefore, tailSince, tailSinceIn, tailTopicBefore, EdgePages, PageMemo, pageRoom, pageTopic, type PagesEdge } from "./store-rev";
import { cardParts, cardState, PendingCards, progressHolds, reserveSeq, settleAt, snapPatch } from "./store-pending";
import { cidHits, first, groupOf, MOVED_SCHEMA, noteMoved, olderRows, parse, strip, unreadSum, withMoved, type Row, type UnreadSum } from "./store-row";
import { CID_BACKFILL, DEVICE_PREFIX, MEMO_GROUP, RECENT_SCAN } from "./constants";
import { migrateLegacy } from "./event-text";
import { EdgeRuns, type RunsEdge } from "./store-runs";
import { EdgeReplies, type RepliesEdge, ReplyMemo } from "./store-reply-edge";
import { DedupeMemo } from "./store-dedupe";
import { ensureColumns, hasTable } from "./schema";
import type { StatOld } from "./topic/store";
import type { StatSink } from "./store-stat";

const COLS = "seq, body", META_FLOOR = "floor";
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
const WARM_GAP = 64; // warmTail: 快照之后最多补读这么多行才值得接 (#1630)
export type TailSnap = { v: number; head: number; cap: number; rows: Envelope[] };
export type TailEdge = { get(): Promise<TailSnap | null>; put(snap: TailSnap): Promise<void>; drop(): Promise<void> };

export class EventStore {
  // 最近事件的内存尾巴 (升序): 规则合并, 总览每次都要看最近几百条, 唤醒后只读一次库, 之后随写入更新
  private tail: Envelope[] | null = null;
  private tailCap = 0;
  private why = "cold"; // 尾巴为什么从库整读 (#1761): 没快照, 版本, 头对不上, 离得太远
  // 快照的写回与删除排成一队, 先后不乱; saving: 队里已有一次写回, 它执行时取当时的 tail
  private edgeQ: Promise<void> = Promise.resolve();
  private saving = false;
  // 进行中的卡 (#1043 #1350): 没落库的最新版 (seq 仍是库里那版的), 按 id; 单条与补拉 (since, 群页, tail) 的读都先盖上 held
  private readonly held = new Map<string, Envelope>();
  readonly cards = new CardOverlay(); // 议题卡读时叠加 (#1622), 内容在议题行
  // 本实例落过库的进行中卡 (#1350): 不在这里的是休眠前开的, 中间版可能已随内存丢了
  private readonly mine = new Set<string>();
  private readonly revs = new RevLog(); // 实例起点后的原地落定 (#1552), 增量读不再扫 ev_rev
  private readonly runs = new ScanRuns(); // 搜索扫过的群流段 (#1606), 再搜只读段外新来的几行
  private readonly pages: EdgePages; // 每群群流与每议题最新一页 (#1741): 读副本回落不再按页重读, 入库追加, 原地改与插行就地改 (#1964), 跨冷唤醒存边缘
  private readonly replies = new ReplyMemo(); // 回复某条的行 (#1794 第四片): turn / thread 的群尾巴扫描只读一次库, 入库追加
  private readonly scan: EdgeRuns; // 段跨冷唤醒存边缘 (#1687)
  private readonly rep: EdgeReplies; // 回复段跨冷唤醒存边缘 (#1957)
  private readonly pending = new PendingCards(); // 动态开张还没正文的回合卡只在内存 (#1631)
  private readonly late = new LateSettles(); // 段里推迟的原地落定 (#1861)
  private readonly dk = new DedupeMemo(); // 去重键查过的行与查无 (#1910), 写 ev 的语句经 this.sql 时作废
  durable = 0; // durable 原地落库的次数 (#1350): 单测与计量分开数
  topicStat: StatSink | null = null; // 议题汇总表 (#1435), Hub 接上; 别的后端 (#1649) 接只记不做的
  private top: number | null = null; // 游标的头 (#22727): ctx/me 每次都要, 写入时跟着推, 删行才重读
  private revHi: number | undefined; // 已发出还没被序列盖住的最大 rev (#22729), 冷实例第一次用时取库里最大的 rev

  constructor(
    private readonly sql: SqlStorage,
    tx: (fn: () => void) => void,
    private readonly edge: TailEdge | null = null,
    runsEdge: RunsEdge | null = null,
    memoEdge: { replies: RepliesEdge | null; pages: PagesEdge | null } | null = null, // 回复段 (#1957) 与最新页 (#1964) 跨冷唤醒存边缘
  ) {
    (this.sql = this.dk.wrap(sql)), (this.scan = new EdgeRuns(this.runs, runsEdge)), (this.rep = new EdgeReplies(this.replies, memoEdge?.replies ?? null)), (this.pages = new EdgePages(new PageMemo(), memoEdge?.pages ?? null));
    this.cards.load = (id) => this.topicStat?.cardOf(id) ?? null;
    sql.exec(`CREATE TABLE IF NOT EXISTS ev (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      ts INTEGER NOT NULL,
      kind TEXT NOT NULL,
      dedupe TEXT,
      body TEXT NOT NULL
    )`);
    sql.exec("CREATE TABLE IF NOT EXISTS ev_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)"), sql.exec(MOVED_SCHEMA);
    sql.exec("CREATE INDEX IF NOT EXISTS ev_dedupe ON ev (dedupe) WHERE dedupe IS NOT NULL");
    tx(() => this.addColumns());
    if (hasTable(sql, "msg")) tx(() => migrateLegacy(sql, strip, groupOf));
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
      this.sql.exec(REV_INDEX);
    }
    this.sql.exec("DROP INDEX IF EXISTS ev_cid"); // #23241: 重发去重从内存尾巴答 (byCid), 每条带 cid 的消息少写一个索引行
    this.sql.exec("CREATE INDEX IF NOT EXISTS ev_gone ON ev (gone) WHERE gone IS NOT NULL");
    this.sql.exec("DROP INDEX IF EXISTS ev_kind");
    this.sql.exec(`CREATE INDEX IF NOT EXISTS ev_kind_rare ON ev (kind, seq) WHERE ${RARE_KIND}`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS ev_stream ON ev (grp, seq) WHERE grp IS NOT NULL AND topic IS NULL");
    // 旧库: 同一事务先建议题行索引再删整群 ev_grp (#1462), 只迁一次
    this.sql.exec(GRP_TOPIC_INDEX);
    this.sql.exec("DROP INDEX IF EXISTS ev_grp");
    this.sql.exec(GRP_REV_INDEX); // 按群的原地落定 (#1630), 旧库第一次唤醒建一次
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
    if (this.pending.has(ev.id)) this.pending.set(live, EventStore.dedupeOf(live)!);
    else this.held.set(ev.id, live);
    return live;
  }

  /** 动态开张还没正文的回合卡只留内存 (#1631, 见 store-pending.ts): 预留自增号当 seq; 不是这种卡或预留不到返回 null, 调用方照常 put。 */
  pendOpen(ev: Envelope): Envelope | null {
    const key = EventStore.dedupeOf(ev);
    const seq = key && !ev.deleted && cardState(ev) === "going" && !cardParts(ev) ? reserveSeq(this.sql, (this.revHi ??= maxRev(this.sql))) : null;
    if (!key || seq === null) return null;
    this.mine.add(ev.id), (this.revHi = 0);
    if (this.top !== null) this.top = Math.max(this.top, seq); // 游标头跟着预留号推 (#22727), 增量读并得到这张卡
    return this.pending.set({ ...ev, seq }, key);
  }

  /** 这张卡还在进行中却不是本实例开的或落过的 (#1350): 休眠前停在内存里的中间版可能丢了, 落定前要从源头重建。 */
  lost(id: string): boolean {
    return !this.mine.has(id);
  }

  private fresh(ev: Envelope | null): Envelope | null {
    return ev ? this.cards.apply(this.held.get(ev.id) ?? ev) : null;
  }

  // 列表读盖上内存里的进行中版 (#1350) 与议题卡的当前内容 (#1622): seq 不变, 顺序不变
  private over(list: Envelope[]): Envelope[] {
    return list.map((e) => this.cards.apply(this.held.get(e.id) ?? e));
  }

  // fresh (#22166): 调用方已确认库里没有这条 (插件后端里的回合卡落定), 不发 DELETE, 只插一行
  put(input: Envelope, now = Date.now(), fresh = false): Envelope {
    // 换新 seq 的覆盖不再带原地落定的版本号 (#1463)
    const ev = input.rev === undefined ? input : ({ ...input, rev: undefined } as Envelope);
    this.held.delete(ev.id), this.late.drop(ev.id), this.pending.drop(ev.id);
    if (cardState(ev) === "going") this.mine.add(ev.id);
    else this.mine.delete(ev.id);
    const old = fresh ? [] : this.sql.exec<StatOld & { grp: string | null }>(`DELETE FROM ev WHERE id = ? RETURNING seq, ts, grp, topic, gone, ${WHO} AS who, json_extract(body, '$.mentions') AS ments`, ev.id).toArray();
    const ins = { seq: insertEv(this.sql, (this.revHi ??= maxRev(this.sql)), [ev.id, ev.ts, ev.kind, EventStore.dedupeOf(ev), strip(ev), groupOf(ev), ev.deleted?.at ?? null, ev.cid ?? null, ev.topic ?? null]) };
    const saved = { ...ev, seq: ins.seq }, dk = EventStore.dedupeOf(ev);
    (this.revHi = 0), dk && this.dk.set(dk, { seq: ins.seq, body: strip(ev) }); // 刚插的这行就是这个键 seq 最大的一行
    if (this.top !== null) this.top = Math.max(this.top, ins.seq);
    if (old[0]) this.scan.gone(old[0].seq, old[0].grp), this.rep.remove(old[0].seq, old[0].grp), noteMoved(this.sql, old[0].seq, ev.id); // 旧号记下指向 (只记 seq 的定位用)
    this.topicStat?.statMove(old[0], saved), this.pages.put(parse({ seq: saved.seq, body: strip(saved) }), groupOf(saved), old[0]), this.replies.put(parse({ seq: saved.seq, body: strip(saved) }), groupOf(saved));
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
    const q = `UPDATE ev SET body = ?, ts = ? WHERE id = ? AND grp IS ? AND topic IS ? AND dedupe IS ? AND cid IS ? AND gone IS NULL AND json_extract(body, '$.data.card.state') = 'going' RETURNING seq, topic`;
    const hit = (this.flushLate(), this.sql).exec<{ seq: number; topic: number | null }>(q, strip(ev), ev.ts, ev.id, groupOf(ev), ev.topic ?? null, EventStore.dedupeOf(ev), ev.cid ?? null).toArray();
    if (!hit.length) return null;
    const saved = { ...ev, seq: hit[0]!.seq };
    this.held.delete(ev.id), this.mine.add(ev.id), (this.durable += 1);
    if (hit[0]!.topic != null) this.topicStat?.mentionAdd(hit[0]!.topic, ev, saved.seq);
    if (this.tail) this.tail = this.tail.map((x) => (x.seq === saved.seq ? saved : x));
    this.inPlace(saved);
    return saved;
  }

  /** 回合卡落定原地写 (#1463, 见 store-rev.ts): 没命中 (撤回, 清群, 已落定) 返回 null, 调用方丢弃, 不退回 put (退回会以新 seq 复活)。 */
  settleInPlace(ev: Envelope): Envelope | null {
    const was = this.pending.get(ev.id);
    if (was) return cardState(ev) === "going" ? null : this.settlePending(ev, was.seq);
    const hi = (this.revHi ??= maxRev(this.sql));
    const out = cardState(ev) === "going" ? null : this.late.on ? this.late.probe(this.sql, ev, groupOf(ev), EventStore.dedupeOf(ev), hi) : settleRow(this.sql, ev, groupOf(ev), EventStore.dedupeOf(ev), strip, hi);
    this.held.delete(ev.id), this.mine.delete(ev.id);
    if (!out) return null;
    if (this.late.on) this.held.set(ev.id, out); // 推迟写的落定版 (#1861): 段内读盖上它, 同 held
    this.revHi = out.rev ?? this.revHi;
    if (this.top !== null) this.top = Math.max(this.top, out.rev ?? 0);
    this.topicStat?.inPlace(out), this.revs.add(out, groupOf(out)); // 议题汇总跟着改 ts; 原地落定记进内存 (#1552)
    if (this.tail) this.tail = this.tail.map((x) => (x.id === out.id ? out : x));
    this.inPlace(out);
    return out;
  }
  settleBatch = <T>(fn: () => Promise<T>): Promise<T> => this.late.run(fn, this.flushLate); // 段里的原地落定推迟到段末 (#1861, 见 store-rev.ts LateSettles)
  private flushLate = (): void => this.late.flush(this.sql, strip).forEach((id) => this.held.delete(id));
  // 没正文就落定的开张卡 (#1631): 按预留 seq 插一行记 rev, 位置不变; 尾巴按 seq 插进去, 快照作废
  private settlePending(ev: Envelope, seq: number): Envelope | null {
    this.pending.drop(ev.id), this.held.delete(ev.id), this.mine.delete(ev.id);
    const out = settleAt(this.sql, ev, seq, EventStore.dedupeOf(ev), groupOf(ev), strip, (this.revHi ??= maxRev(this.sql)));
    if (!out) return null;
    this.topicStat?.statMove(undefined, out), this.revs.add(out, groupOf(out)), this.rep.insert(parse({ seq, body: strip(out) }), groupOf(out)), (this.revHi = 0); // 回复段里按旧号插了一行 (#1957 没满就跟着数)
    if (this.top !== null) this.top = Math.max(this.top, seq, out.rev ?? 0);
    if (this.tail?.length && seq >= this.tail[0]!.seq) this.tail = [...this.tail, out].sort((a, b) => a.seq - b.seq);
    const room = out.topic == null ? groupOf(out) : null;
    if (room !== null) this.scan.insert(parse({ seq, body: strip(out) }), room); // 搜索段按号插进这一行 (#1794, 原来整群作废重扫); 尾巴快照补这一行, 不删 (#1696)
    this.inPlace(out, false);
    return out;
  }

  /** 原地改正文, seq 与索引列不变 (表情反应 #999 用); dedupe 为真时连去重键一起写 (议题卡开张补键, #1567); 没这行回 false。 */
  rewrite(ev: Envelope, dedupe = false): boolean {
    this.flushLate();
    const n = (dedupe ? this.sql.exec("UPDATE ev SET body = ?, dedupe = ? WHERE seq = ? RETURNING seq", strip(ev), EventStore.dedupeOf(ev), ev.seq) : this.sql.exec("UPDATE ev SET body = ? WHERE seq = ? RETURNING seq", strip(ev), ev.seq)).toArray().length;
    if (n) this.topicStat?.inPlace(ev);
    if (n && this.tail) this.tail = this.tail.map((x) => (x.seq === ev.seq ? ev : x));
    if (n && this.held.has(ev.id)) this.held.set(ev.id, ev);
    if (n) this.inPlace(ev);
    return n > 0;
  }

  get(id: string): Envelope | null {
    return this.fresh(first(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE id = ?`, id).toArray())) ?? this.pending.get(id);
  }
  private inGroup = (key: string, groupOnly: boolean) => (e: Envelope) => groupOf(e) === key && (!groupOnly || e.topic == null);

  // 某个群 (channel) 的消息, 给 Agent 读群用; 指标不算消息; groupOnly 只要群流 (不含发进议题的)
  inChannel(channel: string, since: number, limit: number, groupOnly = false): Envelope[] {
    const q = groupOnly ? `SELECT ${COLS} FROM ${evOf(true)} WHERE grp = ? AND seq > ?${STREAM_ONLY} ORDER BY seq LIMIT ?` : `${bothRoutes(COLS, " AND seq > ?2")} LIMIT ?3`;
    const rows = tailSinceIn(this.tail, channel, since, limit, groupOnly, groupOf) ?? this.sql.exec<Row>(q, channel, since, limit).toArray().map(parse); // 尾巴盖得住 since 从尾巴挑 (#1794)
    return this.pending.since(this.over(rows), this.inGroup(channel, groupOnly), since, limit);
  }

  repliesTo(room: string, seq: number, scan: number): Envelope[] { // inChannel(room, seq, scan) 里回复 seq 的行 (#1794, turn / thread): 尾巴盖得住从尾巴挑, 否则问回复段, 同一条只首读; 这个群有没落库或进行中的卡时照旧整读
    const [mine, here] = [(e: Envelope) => e.reply?.seq === seq, (e: Envelope) => groupOf(e) === room];
    if ((this.tail?.length && seq >= this.tail[0]!.seq - 1) || this.pending.any(here) || [...this.held.values()].some(here)) return this.inChannel(room, seq, scan).filter(mine);
    const after = (from: number, n: number) => this.sql.exec<Row>(`${bothRoutes(COLS, " AND seq > ?2")} LIMIT ?3`, room, from, n).toArray().map(parse); // 冷实例接上的段只补读 top 之后 (#1957)
    return this.over(this.replies.read(room, seq, scan, () => after(seq, scan), after)).filter(mine);
  }

  // 按游标增量读一个群 (#1463): seq 之后的新行并上原地落定过 (rev 在游标之后) 的旧行, 按 evCursor 排; inChannel 仍是纯 seq 区间 (取窗口, 取前后文用)
  inChannelSince(channel: string, cursor: number, limit: number, groupOnly = false): Envelope[] {
    const b = this.revs.rows(this.sql, cursor, limit, channel, groupOnly, (s) => this.bySeq(s)) ?? revRowsIn(this.sql, channel, cursor, limit, groupOnly ? STREAM_ONLY : "", parse); // 冷实例只扫本群 (#1630)
    return this.pending.since(this.over(mergeCursor(this.inChannel(channel, cursor, limit, groupOnly), b, limit)), this.inGroup(channel, groupOnly), cursor, limit);
  }

  private revSince(since: number, limit: number, more = "", ...binds: unknown[]): RevPage {
    return revRows(this.sql, since, limit, more, binds, parse);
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
    const rows = this.over(tailTopicBefore(this.tail, topic, before, limit) ?? this.pages.read(pageTopic(topic), before, limit, () => this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE topic = ? AND seq < ? ORDER BY seq DESC LIMIT ?`, topic, before, limit).toArray().map(parse).reverse(), (_k, after, n) => this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE topic = ? AND seq > ? ORDER BY seq DESC LIMIT ?`, topic, after, n).toArray().map(parse).reverse()));
    return this.pending.before(rows, (e) => e.topic === topic, before, limit);
  }

  // 清空一个群 seq < before 的消息 (指标不算), 返回删掉的条数
  clearGroup(key: string, before: number): number {
    this.flushLate();
    (this.tail = null), this.pages.clear(), this.rep.drop(), (this.top = null);
    // 内存里的进行中版跟着清 (#1463): 清掉的卡落定时不再盖回读里
    for (const [id, e] of this.held) if (groupOf(e) === key && e.seq < before) this.held.delete(id);
    this.pending.dropGroup((e) => groupOf(e) === key && e.seq < before);
    this.dropEdge(key);
    this.topicStat?.forget(null);
    const route = (topic: string) => this.sql.exec(`DELETE FROM ev WHERE grp = ? AND seq < ? AND topic ${topic}`, key, before).rowsWritten;
    return route("IS NULL") + route("IS NOT NULL");
  }

  // 群里 before 之前的一页 (升序), 客户端本地翻到头后向云端要更早的; groupOnly 同 inChannel
  groupBefore(key: string, before: number, limit: number, groupOnly = false): Envelope[] {
    const q = groupOnly ? `SELECT ${COLS} FROM ${evOf(true)} WHERE grp = ? AND seq < ?${STREAM_ONLY} ORDER BY seq DESC LIMIT ?` : `${bothRoutes(COLS, " AND seq < ?2", true)} LIMIT ?3`;
    const read = () => this.sql.exec<Row>(q, key, before, limit).toArray().map(parse).reverse();
    const rows = this.over(tailBefore(this.tail, key, before, limit, groupOnly, groupOf) ?? (groupOnly ? this.pages.read(pageRoom(key), before, limit, read, (_k, after, n) => this.sql.exec<Row>(`SELECT ${COLS} FROM ${evOf(true)} WHERE grp = ? AND seq > ?${STREAM_ONLY} ORDER BY seq DESC LIMIT ?`, key, after, n).toArray().map(parse).reverse()) : read())); // 尾巴里够数先答 (#1553), 群流再看记住的最新页 (#1741)
    return this.pending.before(rows, this.inGroup(key, groupOnly), before, limit);
  }
  warmRuns = (key: string): Promise<void> => this.scan.load(key); // 冷实例搜这个群前接上边缘存的段 (#1687)
  runsIdle = (): Promise<unknown> => Promise.all([this.scan.idle(), this.rep.idle(), this.pages.idle()]);
  warmReplies = (room: string): Promise<void> => this.rep.load(room); warmPage = (key: string): Promise<void> => this.pages.load(key); // 冷实例问 turn / thread 与读最新页前接上边缘存的回复段 (#1957) 与那页 (#1964)

  /** 搜索用的 groupBefore(key, before, limit, true) (#1606): 尾巴不够时先问扫过的段, 只读段外缺的那截; 结果与读库相同。 */
  scanBefore(key: string, before: number, limit: number): Envelope[] {
    return this.over(tailBefore(this.tail, key, before, limit, true, groupOf) ?? this.runs.read(key, before, limit, (g, from, to, n, why) => this.sql.exec<Row>(`SELECT ${COLS} FROM ${evOf(true)} WHERE grp = ? AND seq >= ? AND seq < ?${STREAM_ONLY} ORDER BY seq DESC LIMIT ? /* scan ${why} */`, g, from, to, n).toArray().map(parse).reverse()));
  }

  // 群里 after < seq < before 之间不是 me 发的, 没撤回的消息条数, 最多数到 cap; groupOnly 同 inChannel。unreadSum: 会话列表角标 (#529, 只数群流, 带 @我)
  unreadBetween(key: string, after: number, before: number, me: string, cap: number, groupOnly = false): number {
    return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM (${groupOnly ? `SELECT 1 FROM ${evOf(true)} WHERE grp = ?1 AND seq > ?2 AND seq < ?3${STREAM_ONLY}${UNREAD}` : bothRoutes("seq", ` AND seq > ?2 AND seq < ?3${UNREAD}`)} LIMIT ?5)`, key, after, before, me, cap).one().n;
  }
  unreadSum = (key: string, after: number, me: string, cap: number, since = 0): UnreadSum => unreadSum(this.sql, key, after, me, cap, since);

  // 清掉过期墓碑; floor 记下被清掉的最大 seq, since 早于它的设备需要整体重拉
  pruneTombstones(cutoff: number): number {
    this.flushLate();
    const m = this.scan.pruned(this.sql, cutoff); // 搜索段只摘掉被清的行 (#1794), 太多才换代
    if (!m) return 0;
    const n = this.sql.exec("DELETE FROM ev WHERE gone < ?", cutoff).rowsWritten;
    (this.top = null), this.pages.clear(), this.rep.drop();
    // 清的是撤回已久的墓碑, 一般不在尾巴里: 尾巴只去掉清掉的并补齐, 快照里没有就不删; 议题汇总只算活消息, 不用作废
    const old = (x: Envelope) => x.deleted != null && x.deleted.at < cutoff;
    if (this.tail?.some(old)) (this.tail = this.tail.filter((x) => !old(x))), this.extend(this.tailCap);
    else if (this.tail || !this.edge) this.saveEdge();
    else this.edgeQ = this.edgeQ.then(async () => ((await this.edge!.get().catch(() => null))?.rows.some(old) ? this.edge!.drop().catch(() => undefined) : undefined));
    this.sql.exec("INSERT INTO ev_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = MAX(v, excluded.v)", META_FLOOR, m);
    return n;
  }

  /** 新号一定大于 min (#1649 换后端): 只改内存里的取号下界, 序列还没有这一行 (空库) 时补一行。 */
  raise(min: number): void {
    if (!this.sql.exec("SELECT 1 FROM sqlite_sequence WHERE name = 'ev'").toArray().length) this.sql.exec("INSERT INTO sqlite_sequence (name, seq) VALUES ('ev', ?)", min);
    this.revHi = Math.max((this.revHi ||= maxRev(this.sql)), min);
  }

  floor(): number {
    return this.sql.exec<{ v: number }>("SELECT v FROM ev_meta WHERE k = ?", META_FLOOR).toArray()[0]?.v ?? 0;
  }

  /** 重连补发 (#1622): since 之后改过内容的议题卡 (卡在原位, seq 早于 since) 一并补上; 没改过的不读库。 */
  withCards(evs: Envelope[], since: number, grps?: readonly string[]): Envelope[] {
    const have = new Set(evs.map((e) => e.id));
    const more = this.cards.touched(since, grps && new Set(grps)).filter((id) => !have.has(id)).flatMap((id) => this.get(id) ?? []);
    return more.length ? [...evs, ...more] : evs;
  }
  tsAt = (seq: number): number => this.bySeq(seq)?.ts ?? 0; // 触发时刻 (#1741): 门面 EvStore 记住普通消息的, 这里只给直接拿 EventStore 当宿主的单测
  bySeq(seq: number): Envelope | null {
    return this.fresh(this.tail?.length && seq >= this.tail[0]!.seq ? tailAt(this.tail, seq) : first(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq = ?`, seq).toArray())) ?? this.pending.bySeq(seq); // 尾巴里的先查尾巴 (#1546)
  }
  /** 按 seq 批量取 (合并转发详情), 升序; 换过号的给当前版 (seq 是新号), 不存在的不返回。 */
  bySeqs(seqs: number[]): Envelope[] {
    if (!seqs.length) return [];
    const marks = seqs.map(() => "?").join(", ");
    return this.over(withMoved(this.sql, seqs, this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq IN (${marks}) ORDER BY seq`, ...seqs).toArray(), COLS).map(parse));
  }

  /** 按 cid 找 ts 不早于 since 的消息, 发送重发去重用 (#23241 不建 ev_cid 索引): 先接上内存尾巴 (入库合并本就要读), 见 cidHits。 */
  async byCid(cid: string, since: number): Promise<Envelope[]> {
    return cidHits(this.sql, await this.latest(RECENT_SCAN), cid, since, (l) => this.over(l));
  }
  byDedupeOnce = (key: string): Envelope | null => this.byDedupe(key); bySeqOnce = (seq: number): Envelope | null => this.bySeq(seq); // 记住查无与原消息 (#1945) 是门面 EvStore 的, 这里只给直接拿 EventStore 当宿主的单测
  byDedupe(key: string): Envelope | null {
    const had = this.dk.get(key), row = had !== undefined ? had : this.dk.set(key, this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE dedupe = ? ORDER BY seq DESC LIMIT 1`, key).toArray()[0] ?? null);
    return this.fresh(row && parse(row)) ?? this.pending.byDedupe(key);
  }

  // 去重键以 prefix 开头的全部 (走 dedupe 索引的范围扫描)
  byDedupePrefix(prefix: string): Envelope[] {
    return this.over(this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE dedupe >= ? AND dedupe < ? ORDER BY seq`, prefix, `${prefix}\uffff`).toArray().map(parse));
  }

  // 全部群 seq 之后的 (全局流 scan, ?since 补拉, 重连补发): 尾巴盖住游标之后的全部行就从尾巴答, 原地落定从内存挑 (#1587), 都不读库
  since(seq: number, limit: number, kind?: Kind): Envelope[] {
    const rows =
      tailSince(this.tail, seq, limit, kind) ??
      (kind ? this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq > ? AND kind = ?${kindOnly(kind)} ORDER BY seq LIMIT ?`, seq, kind, limit) : this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq > ? ORDER BY seq LIMIT ?`, seq, limit)).toArray().map(parse);
    const b = this.revs.rows(this.sql, seq, limit, null, false, (s) => this.bySeq(s), kind) ?? (kind ? this.revSince(seq, limit, " AND kind = ?", kind) : this.revSince(seq, limit));
    return this.pending.since(this.over(mergeCursor(rows, b, limit)), (e) => !kind || e.kind === kind, seq, limit);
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
    if (this.tail) {
      if (n > this.tailCap) this.extend(n);
    } else (this.tail = []), (this.tailCap = 0), this.extend(n, this.why); // 整读的语句尾注明为什么没接上快照, 计量里分得开
    return this.over(this.tail.slice(-n));
  }

  // 尾巴是库里 seq 不小于首条的全部行: 要的比它多时只补读首条之前缺的那段, 不整段重读
  private extend(n: number, why?: string): void {
    this.tail = [...olderRows(this.sql, this.tail![0]?.seq ?? Number.MAX_SAFE_INTEGER, n - this.tail!.length, why), ...this.tail!];
    (this.tailCap = Math.max(this.tailCap, n)), this.saveEdge();
  }

  /**
   * 同 recent(n), 冷实例先从边缘快照接上 tail (#1389), 不再整段读库: 读 MAX(seq) 1 行, 再读快照之后的新行 (最多 cap 条, 取最新的),
   * 按 id 合并 (覆盖 put 是同 id 删旧插新); 快照容量比 n 小也接上, 缺的旧段由 recent 补读。没有快照, 版本不对或库里 head 比快照还小才整段读。
   */
  async latest(n: number): Promise<Envelope[]> {
    await this.warm();
    return this.recent(n);
  }

  /** 外接令牌读 (#1630): 冷实例边缘快照离 head 不超过 gap 行才接上尾巴, 群页, 议题页, 搜索首段从尾巴答; 太旧不接 (补读比省的还多), 照旧读库。 */
  async warmTail(gap = WARM_GAP): Promise<void> {
    if (!this.tail) await this.warm(gap);
  }

  private async warm(gap = Number.MAX_SAFE_INTEGER): Promise<void> {
    if (!this.edge || this.tail) return;
    const snap = await this.edge.get().catch(() => null);
    if (this.tail) return;
    if (!snap || snap.v !== TAIL_V) return void (this.why = snap ? "ver" : "no_snap");
    const head = this.maxSeq();
    if (head < snap.head) return (this.why = "head"), this.dropEdge();
    if (head - snap.head > gap) return void (this.why = "gap");
    const add = head > snap.head ? this.sql.exec<Row>(`SELECT ${COLS} FROM ev WHERE seq > ? ORDER BY seq DESC LIMIT ?`, snap.head, snap.cap).toArray().map(parse).reverse() : [];
    const ids = new Set(add.map((x) => x.id));
    this.tail = [...snap.rows.filter((x) => !ids.has(x.id)), ...add].slice(-snap.cap);
    this.tailCap = snap.cap;
    if (add.length) this.saveEdge();
  }

  /** 快照的写回与删除都做完 (单测与收尾用)。 */
  edgeIdle = (): Promise<void> => this.edgeQ;

  // 改了或补进 seq 不超过快照头的行 (增量补不到): tail 在内存就写回快照; 冷实例只改快照里那一行 (#1534) 或按 seq 插进去 (#1696), 不再删快照逼下次整读
  private inPlace(ev: Envelope, scan = true): void {
    (this.held.has(ev.id) ? this.pages.drop({ grp: groupOf(ev), topic: ev.topic }) : this.pages[scan ? "patch" : "insert"](parse({ seq: ev.seq, body: strip(ev) }), groupOf(ev))), this.rep.patch(ev, groupOf(ev)); // 页里就地改 / 按号插 (#1964), 推迟写的落定版还没进库照旧整页作废
    if (scan) this.scan.patch(ev, groupOf(ev));
    const edge = this.edge;
    if (this.tail || !edge) return this.saveEdge();
    this.edgeQ = this.edgeQ.then(async () => {
      const snap = await edge.get().catch(() => null);
      const rows = snap && snap.v === TAIL_V ? snapPatch(snap.rows, snap.head, snap.cap, ev) : null;
      if (snap && rows) await edge.put({ ...snap, rows }).catch(() => edge.drop().catch(() => undefined));
    });
  }

  private saveEdge(): void {
    const edge = this.edge;
    if (!edge || this.saving) return;
    this.saving = true;
    this.edgeQ = this.edgeQ.then(async () => {
      this.saving = false;
      const rows = this.tail;
      if (rows) await edge.put({ v: TAIL_V, head: rows[rows.length - 1]?.seq ?? 0, cap: this.tailCap, rows }).catch(() => undefined);
    });
  }

  // 搜索段 (#1687): 不给群是全部作废 (清墓碑, 快照对不上), 给群只作废那个群 (清群, 段中间插了行), null 不动
  private dropEdge(room?: string | null): void {
    if (room === undefined) this.scan.drop();
    else if (room !== null) this.scan.forget(room);
    if (this.edge) this.edgeQ = this.edgeQ.then(() => this.edge!.drop().catch(() => undefined));
  }

  // 库里最大的 seq (尾巴快照接续用, 不管 rev)
  private maxSeq(): number {
    return this.sql.exec<{ head: number | null }>("SELECT MAX(seq) AS head FROM ev").one().head ?? 0;
  }

  // 游标的头 (#1463): 原地落定的 rev 可能比最大 seq 还大, 一并算 (走 ev_rev 取最大, 1 行读)
  head(): number {
    return (this.top ??= Math.max(this.maxSeq(), maxRev(this.sql)));
  }
}

export { pagesEdge, repliesEdge, runsEdge, tailEdge, topicEdge } from "./store-edge";
export { groupOf } from "./store-row";
