import { MENTION_ALL, type Envelope } from "@hx-aioa/protocol";
import { DEVICE_PREFIX, MEMO_GROUP, USER_SOURCE_PREFIX } from "./constants";

// ev 行与信封互转 (从 store.ts 挪出, 规范 4.1 行数): 库里 body 不存 seq, 读回时用行的 seq
export type Row = { seq: number; body: string };

export function strip(ev: Envelope): string {
  const { seq: _seq, ...rest } = ev;
  return JSON.stringify(rest);
}

export function parse(row: Row): Envelope {
  return { ...(JSON.parse(row.body) as Envelope), seq: row.seq };
}

/** 首条 before 之前的 need 行 (升序): 尾巴不够时只补读缺的那段; why 给了是没有尾巴的整读 (语句尾注明原因, 计量里分得开)。 */
export const olderRows = (sql: SqlStorage, before: number, need: number, why?: string): Envelope[] =>
  need <= 0 ? [] : (why === undefined ? sql.exec<Row>("SELECT seq, body FROM ev WHERE seq < ? ORDER BY seq DESC LIMIT ?", before, need) : sql.exec<Row>(`SELECT seq, body FROM ev ORDER BY seq DESC LIMIT ? /* tail ${why} */`, need)).toArray().map(parse).reverse();

const CID_PAGE = 64; // cidHits: 尾巴盖不住窗口时往前一页读几行

/**
 * 重发去重 (#23241): tail 是内存尾巴 (升序)。带 cid 的行 ts 就是落库时刻, 它已在窗口外则 seq 比它小的都更早落库, 不用再往前看;
 * 尾巴里有这样一行就只在尾巴里挑, 不读库; 没有 (窗口里的消息比尾巴多, 或别的行 ts 不是落库时刻) 从尾巴之前按 seq 一页页倒读到有这样一行或读完。
 */
export function cidHits(sql: SqlStorage, tail: Envelope[], cid: string, since: number, over: (l: Envelope[]) => Envelope[]): Envelope[] {
  const hit = (ev: Envelope) => ev.cid === cid && ev.ts >= since;
  const past = (ev: Envelope) => ev.cid !== undefined && ev.ts < since;
  const out = tail.filter(hit);
  if (tail.some(past)) return out;
  for (let before = tail[0]?.seq ?? Number.MAX_SAFE_INTEGER; ; ) {
    const page = olderRows(sql, before, CID_PAGE);
    out.unshift(...over(page.filter(hit)));
    if (page.length < CID_PAGE || page.some(past)) return out;
    before = page[0]!.seq;
  }
}

export function first(rows: Row[]): Envelope | null {
  const r = rows[0];
  return r ? parse(r) : null;
}

/** 事件所属的群: 有 channel 用 channel, 人自己发的 (旧: 设备 id, 新: user:) 进备忘, 否则按来源; 指标不属于任何群。 */
export function groupOf(ev: Envelope): string | null {
  if (ev.kind === "metric") return null;
  if (ev.channel) return ev.channel;
  if (ev.source.id.startsWith(DEVICE_PREFIX) || ev.source.id.startsWith(USER_SOURCE_PREFIX)) return MEMO_GROUP;
  return ev.source.name || ev.source.id;
}

// 换过 seq 的消息 (#29530 同类入口): 覆盖 put 同 id 删旧行换新 seq, 只记 seq 的定位 (待办来源, 知识库引用, 议题进度, @ 投递链接, 合并转发 refs) 按旧号就找不到了。
// 每次换号记一行 旧 seq -> id (rowid 表, 1 行写, 不建别的索引); 按 seq 取时缺的再查这张表按 id 取当前版。换过多次的每个旧号都指向同一个 id, 不用追链;
// 原消息真删 (清墓碑, 清群) 后旧号按 id 查不到, 照常当不存在。
export const MOVED_SCHEMA = "CREATE TABLE IF NOT EXISTS ev_moved (seq INTEGER PRIMARY KEY, id TEXT NOT NULL)";

/** 记下旧号指向的消息 id; 同一个旧号不会再被分出去, 重放时覆盖即可。 */
export function noteMoved(sql: SqlStorage, seq: number, id: string): void {
  sql.exec("INSERT INTO ev_moved (seq, id) VALUES (?, ?) ON CONFLICT(seq) DO UPDATE SET id = excluded.id", seq, id);
}

/** rows 是按 seq 查到的行; 没查到的号按 ev_moved 找到它现在那一行补上, 同一条只出现一次, 按 seq 升序。 */
export function withMoved(sql: SqlStorage, seqs: number[], rows: Row[], cols: string): Row[] {
  const hit = new Set(rows.map((r) => r.seq));
  const miss = seqs.filter((s) => !hit.has(s));
  if (!miss.length) return rows;
  const marks = miss.map(() => "?").join(", ");
  const moved = sql.exec<Row>(`SELECT ${cols} FROM ev WHERE id IN (SELECT id FROM ev_moved WHERE seq IN (${marks}))`, ...miss).toArray();
  return moved.length ? [...rows, ...moved.filter((r) => !hit.has(r.seq))].sort((a, b) => a.seq - b.seq) : rows;
}

// 会话列表角标 (#529): 一个群群流里 after 之后 (给了 since 只数 since 之后的增量) 别人发的, 没撤回的, 从新往旧最多数 cap 条;
// 一次读出条数, 其中有没有 @我 (含 @所有人) 与最早一条的 seq。stale: 增量里有撤回 / 删除墓碑指向 (after, since] 的旧消息, 或换号覆盖了那段里的消息, 之前数的作废要重数
export type UnreadSum = { n: number; mention: boolean; first: number | null; stale: boolean };
const UNREAD_SUM =
  "SELECT COUNT(*) AS n, MIN(seq) AS first, MAX(m) AS m FROM (SELECT seq, EXISTS (SELECT 1 FROM json_each(body, '$.mentions') WHERE value IN (?3, ?5)) AS m FROM ev INDEXED BY ev_stream WHERE grp = ?1 AND seq > ?2 AND topic IS NULL AND gone IS NULL AND COALESCE(json_extract(body, '$.by'), '') <> ?3 ORDER BY seq DESC LIMIT ?4)";
const UNREAD_STALE = "SELECT 1 FROM ev INDEXED BY ev_stream WHERE grp = ?1 AND seq > ?2 AND topic IS NULL AND gone IS NOT NULL AND json_extract(body, '$.deleted.seq') > ?3 AND json_extract(body, '$.deleted.seq') <= ?2 LIMIT 1";
// 覆盖 put 换了新号 (#2214, 回合卡落定, 改消息): 旧号在 (after, since] 里已数过, 新号又在增量里, 也要整群重数; 只在增量里有行时查
const UNREAD_MOVED = "SELECT 1 FROM ev_moved WHERE seq > ?3 AND seq <= ?2 AND id IN (SELECT id FROM ev INDEXED BY ev_stream WHERE grp = ?1 AND seq > ?2 AND topic IS NULL) LIMIT 1";
export function unreadSum(sql: SqlStorage, key: string, after: number, me: string, cap: number, since = 0): UnreadSum {
  const from = Math.max(after, since);
  const r = sql.exec<{ n: number; first: number | null; m: number | null }>(UNREAD_SUM, key, from, me, cap, MENTION_ALL).one();
  const stale = since > after && (sql.exec(UNREAD_STALE, key, since, after).toArray().length > 0 || (r.n > 0 && sql.exec(UNREAD_MOVED, key, since, after).toArray().length > 0));
  return { n: r.n, mention: Boolean(r.m), first: r.n ? r.first : null, stale };
}
