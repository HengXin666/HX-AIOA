import { parseProgressCard, type ProgressCard } from "@hx-aioa/protocol";
import { adoptLegacy, HT } from "./tables";

// 一张进度卡 (#612 P11): 发在哪个群, 跟哪个 issue, 归哪把外接令牌与哪个 hxoa 连接令牌; u 是映射主人 (删账号时清)
export type CardRow = {
  id: string;
  channel: string;
  issue: number;
  grant: string;
  conn: string;
  tok: string;
  u: string;
  created: number;
  // 上一次把卡片发进群的时刻; dirty: 节流期间攒下没发的新内容
  wrote: number;
  dirty: boolean;
  done: boolean;
  card: ProgressCard;
};

type Row = { id: string; channel: string; issue: number; grant: string; conn: string; tok: string; u: string; created: number; wrote: number; dirty: number; done: number; body: string };
const COLS = "id, channel, issue, grant, conn, tok, u, created, wrote, dirty, done, body";

function rowOf(r: Row): CardRow | null {
  const card = parseProgressCard(JSON.parse(r.body));
  return card ? { id: r.id, channel: r.channel, issue: r.issue, grant: r.grant, conn: r.conn, tok: r.tok, u: r.u, created: r.created, wrote: r.wrote, dirty: !!r.dirty, done: !!r.done, card } : null;
}

// 新的在前, 与库里 ORDER BY created DESC, id DESC 一致
const tokKey = (conn: string, tok: string) => `${conn}\u0001${tok}`;
const newest = (a: CardRow, b: CardRow): number => b.created - a.created || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** 进度卡的存储, 和映射同一个库; 每张卡一行, 只有开卡, 状态变, PR 事件, 收卡才就地改 (#1424), 别的新内容只在内存。 */
export class CardStore {
  // 只在内存的新内容 (#1424): 同状态的进度与节流期的 dirty 不写库, 读时盖上; 状态变, PR 事件, 收卡 put 时清掉。休眠丢了就是库里上一次状态变化那版
  private readonly mem = new Map<string, CardRow>();
  // 每把外接令牌开着的卡 (#1489): 群里的 Agent 列表每把令牌都问, 按令牌读一次库留下 (没有也留), put 就地增改, 收卡移除, purge 清空
  private readonly openByGrant = new Map<string, CardRow[]>();
  // 每个连接令牌开着的卡 (#1518): hxoa 每次推心跳逐令牌都问, 按 (conn, tok) 读一次库留下 (没有也留), put 就地增改, purge 清空
  private readonly openByTok = new Map<string, CardRow[]>();
  // 已按接入读齐开卡的接入 (#1555): 冷唤醒每条接入走部分索引读一次开着的卡, 这条接入别的令牌从内存答 "没有", 不再逐令牌查
  private readonly connRead = new Set<string>();

  constructor(private readonly sql: SqlStorage) {
    adoptLegacy(sql, "card");
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.card} (id TEXT PRIMARY KEY, channel TEXT NOT NULL, issue INTEGER NOT NULL, grant TEXT NOT NULL, conn TEXT NOT NULL, tok TEXT NOT NULL, u TEXT NOT NULL, created INTEGER NOT NULL, wrote INTEGER NOT NULL, dirty INTEGER NOT NULL, done INTEGER NOT NULL, body TEXT NOT NULL)`);
    sql.exec(`CREATE INDEX IF NOT EXISTS ${HT.cardTok} ON ${HT.card} (conn, tok, done)`);
    sql.exec(`CREATE INDEX IF NOT EXISTS ${HT.cardIssue} ON ${HT.card} (issue, done)`);
    sql.exec(`CREATE INDEX IF NOT EXISTS ${HT.cardGrant} ON ${HT.card} (grant, done)`);
    // 只收开着的卡 (#1555): 按接入读开卡只读开卡行, 开卡收卡各多写 1 行索引
    sql.exec(`CREATE INDEX IF NOT EXISTS ${HT.cardOpen} ON ${HT.card} (conn) WHERE done = 0`);
  }

  /** 记下新内容只放内存 (#1424); 查询条件用到的列 (群, issue, 令牌, done) 不会变, 读时按 id 盖上即可。 */
  hold(c: CardRow): void {
    this.mem.set(c.id, c);
  }

  /** 这条接入有节流期攒下没发的卡 (dirty 只在内存): 内容没变的心跳据此仍跑一次进度卡把它补发出去。 */
  dirtyIn(conn: string): boolean {
    for (const c of this.mem.values()) if (c.conn === conn && c.dirty && !c.done) return true;
    return false;
  }

  put(c: CardRow): void {
    this.mem.delete(c.id);
    for (const [m, k] of [[this.openByGrant, c.grant], [this.openByTok, tokKey(c.conn, c.tok)]] as const) {
      const open = m.get(k) ?? (m === this.openByTok && this.connRead.has(c.conn) ? [] : undefined);
      if (!open) continue;
      const rest = open.filter((x) => x.id !== c.id);
      if (!c.done) rest.push(c);
      m.set(k, rest.sort(newest));
    }
    this.sql.exec(
      `INSERT INTO ${HT.card} (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET wrote = excluded.wrote, dirty = excluded.dirty, done = excluded.done, body = excluded.body`,
      c.id, c.channel, c.issue, c.grant, c.conn, c.tok, c.u, c.created, c.wrote, c.dirty ? 1 : 0, c.done ? 1 : 0, JSON.stringify(c.card),
    );
  }

  private rows(where: string, ...args: (string | number)[]): CardRow[] {
    return this.sql.exec<Row>(`SELECT ${COLS} FROM ${HT.card} WHERE ${where} ORDER BY created DESC, id DESC`, ...args).toArray().map(rowOf).filter((c): c is CardRow => !!c).map((c) => this.mem.get(c.id) ?? c);
  }

  get(id: string): CardRow | null {
    return this.rows("id = ?", id)[0] ?? null;
  }

  /** 这个连接令牌还开着的卡, 新的在前 (只有最新一张跟进度)。 */
  openOf(conn: string, tok: string): CardRow[] {
    if (!this.connRead.has(conn)) {
      const by = new Map<string, CardRow[]>();
      for (const c of this.sql.exec<Row>(`SELECT ${COLS} FROM ${HT.card} INDEXED BY ${HT.cardOpen} WHERE conn = ? AND done = 0`, conn).toArray().map(rowOf)) if (c) by.set(c.tok, [...(by.get(c.tok) ?? []), c]);
      for (const [t, open] of by) this.openByTok.set(tokKey(conn, t), open.sort(newest));
      this.connRead.add(conn);
    }
    return (this.openByTok.get(tokKey(conn, tok)) ?? []).map((c) => this.mem.get(c.id) ?? c);
  }

  /** 这把外接令牌在这个群还开着的卡, 新的在前 (#779 右栏与胶囊只用第一张)。 */
  openIn(channel: string, grant: string): CardRow[] {
    let open = this.openByGrant.get(grant);
    if (!open) {
      open = this.sql.exec<Row>(`SELECT ${COLS} FROM ${HT.card} WHERE grant = ? AND done = 0`, grant).toArray().map(rowOf).filter((c): c is CardRow => !!c).sort(newest);
      this.openByGrant.set(grant, open);
    }
    return open.filter((c) => c.channel === channel).map((c) => this.mem.get(c.id) ?? c);
  }

  /** 跟这个 issue 还开着的卡 (PR 事件按 Closes #N 找)。 */
  openByIssue(issue: number): CardRow[] {
    return this.rows("issue = ? AND done = 0", issue);
  }

  /** 这个群里这把令牌跟这个 issue 的卡, 开着收了都算 (Hark 的活只出一张)。 */
  find(channel: string, issue: number, grant: string): CardRow | null {
    return this.rows("channel = ? AND issue = ? AND grant = ?", channel, issue, grant)[0] ?? null;
  }

  purge(uid: string): number {
    for (const [id, c] of this.mem) if (c.u === uid) this.mem.delete(id);
    this.openByGrant.clear();
    this.openByTok.clear();
    this.connRead.clear();
    return this.sql.exec(`DELETE FROM ${HT.card} WHERE u = ?`, uid).rowsWritten;
  }
}
