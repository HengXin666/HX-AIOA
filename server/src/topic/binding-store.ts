import { applyBindingEvent, closesIssues, issueOfBranchTail, prOfCommitTitle, type Binding, type BindingEvent } from "@hx-aioa/protocol";

// 原话绑定 (#2169): 每句原话一行, 主键 (room, seq); issue -> 原话, PR -> 原话的反查各一张表, 只在绑定新增 issue / PR 时插
type Row = { body: string };
type Key = { room: string; seq: number };
// 写进库的一步: 写之前与之后 (提醒据此判前进, 重放不写也就没有这一步)
export type BindingStep = { was: Binding | undefined; now: Binding };
const DDL = [
  "CREATE TABLE IF NOT EXISTS topic_bind (room TEXT NOT NULL, seq INTEGER NOT NULL, topic INTEGER, body TEXT NOT NULL, PRIMARY KEY (room, seq)) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS topic_bind_topic ON topic_bind (topic) WHERE topic IS NOT NULL",
  "CREATE TABLE IF NOT EXISTS topic_bind_issue (issue INTEGER NOT NULL, room TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (issue, room, seq)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS topic_bind_pr (pr INTEGER NOT NULL, room TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (pr, room, seq)) WITHOUT ROWID",
];

/** 绑定表 (#1751): Hub 的 init 里第一次建; 请求里的兜底由 SchemaVer 跳过。 */
export function bindingSchema(sql: SqlStorage): void {
  for (const d of DDL) sql.exec(d);
}

// PR 事件过切点 vcs.pr.event 的那几项
export type PrFact = { action: "opened" | "merged" | "closed"; number: number; url: string; body: string; branch: string; at: number };
// 部署成功的那次运行: 跑在哪个提交 (标题末尾 (#PR)) 与运行链接
export type DeployFact = { title: string; url: string; at: number };

export class BindingStore {
  private ready = false;
  // all() 的内存副本: 同一次唤醒里再开总账不再读整表, 绑定有写或删时作废
  private every: Binding[] | null = null;

  constructor(private readonly sql: SqlStorage) {}

  private db(): SqlStorage {
    if (!this.ready) (bindingSchema(this.sql), (this.ready = true));
    return this.sql;
  }

  get(room: string, seq: number): Binding | undefined {
    const r = this.db().exec<Row>("SELECT body FROM topic_bind WHERE room = ? AND seq = ?", room, seq).toArray()[0];
    return r ? (JSON.parse(r.body) as Binding) : undefined;
  }

  /** 一个事件并进这句原话的绑定; 没变不写, 变了一次主键 upsert, 新认的 issue / PR 各插一行反查; steps 给了就记下写了的这一步。 */
  apply(room: string, seq: number, ev: BindingEvent, steps?: BindingStep[]): Binding {
    const was = this.get(room, seq);
    const b = applyBindingEvent(was, { room, seq }, ev);
    if (b === was) return b;
    const db = this.db();
    this.every = null;
    db.exec("INSERT INTO topic_bind (room, seq, topic, body) VALUES (?, ?, ?, ?) ON CONFLICT (room, seq) DO UPDATE SET topic = excluded.topic, body = excluded.body", room, seq, b.topic ?? null, JSON.stringify(b));
    for (const n of b.issues) if (!was?.issues.includes(n)) db.exec("INSERT OR IGNORE INTO topic_bind_issue (issue, room, seq) VALUES (?, ?, ?)", n, room, seq);
    for (const n of b.prs) if (!was?.prs.includes(n)) db.exec("INSERT OR IGNORE INTO topic_bind_pr (pr, room, seq) VALUES (?, ?, ?)", n, room, seq);
    steps?.push({ was, now: b });
    return b;
  }

  /** 跟这个 issue 的原话; room 给了只取这个群的。 */
  keysOf(issue: number, room?: string): Key[] {
    const rows = this.db().exec<Key>("SELECT room, seq FROM topic_bind_issue WHERE issue = ?", issue).toArray();
    return room === undefined ? rows : rows.filter((k) => k.room === room);
  }

  /** 事件并进跟这个 issue 的每句原话。 */
  applyIssue(issue: number, ev: BindingEvent, room?: string, steps?: BindingStep[]): Binding[] {
    return this.keysOf(issue, room).map((k) => this.apply(k.room, k.seq, ev, steps));
  }

  private keysOfPr(pr: number): Key[] {
    return this.db().exec<Key>("SELECT room, seq FROM topic_bind_pr WHERE pr = ?", pr).toArray();
  }

  /** PR 打开 / 合入: 正文 Closes #N 与分支名末尾 -iN 认 issue, 合入时 Closes 的随之算关; 没合就关的只记在已跟它的原话上, 不推进。 */
  applyPr(x: PrFact, steps?: BindingStep[]): Binding[] {
    const ev = { kind: "pr", action: x.action, pr: x.number, url: x.url, at: x.at } as const;
    if (x.action === "closed") return this.keysOfPr(x.number).map((k) => this.apply(k.room, k.seq, ev, steps));
    const closes = closesIssues(x.body);
    const tail = issueOfBranchTail(x.branch);
    const issues = [...new Set([...closes, ...(tail ? [tail] : [])])];
    const keys = new Map(issues.flatMap((n) => this.keysOf(n)).map((k) => [`${k.room}\u0000${k.seq}`, k]));
    return [...keys.values()].map((k) => this.apply(k.room, k.seq, x.action === "merged" ? { ...ev, closes } : ev, steps));
  }

  /** 部署成功: 提交标题末尾 (#PR) 认 PR, 跟这个 PR 的每句原话记部署证据并推进到 deployed; 认不出不读库。 */
  applyDeploy(x: DeployFact, steps?: BindingStep[]): Binding[] {
    const pr = prOfCommitTitle(x.title);
    if (!pr) return [];
    return this.keysOfPr(pr).map((k) => this.apply(k.room, k.seq, { kind: "deploy", ref: x.url, at: x.at }, steps));
  }

  /** 议题下的绑定, 按原话 seq 排。 */
  ofTopic(topic: number): Binding[] {
    return this.db().exec<Row>("SELECT body FROM topic_bind WHERE topic = ? ORDER BY seq", topic).toArray().map((r) => JSON.parse(r.body) as Binding);
  }

  /** 一个群的绑定 (主键前缀扫, hxoa 派活上报找要回给 hxoad 的打回用)。 */
  ofRoom(room: string): Binding[] {
    return this.db().exec<Row>("SELECT body FROM topic_bind WHERE room = ?", room).toArray().map((r) => JSON.parse(r.body) as Binding);
  }

  /** 全部原话绑定 (落实总账 #2259 跨群汇总用): 一句原话一行, 只在主人打开总账时读一次。 */
  all(): Binding[] {
    this.every ??= this.db().exec<Row>("SELECT body FROM topic_bind").toArray().map((r) => JSON.parse(r.body) as Binding);
    return this.every;
  }

  /** 删群或清空 (before 之前) 时跟着删。 */
  dropRoom(room: string, before = Number.MAX_SAFE_INTEGER): void {
    const db = this.db();
    this.every = null;
    db.exec("DELETE FROM topic_bind WHERE room = ? AND seq < ?", room, before);
    db.exec("DELETE FROM topic_bind_issue WHERE room = ? AND seq < ?", room, before);
    db.exec("DELETE FROM topic_bind_pr WHERE room = ? AND seq < ?", room, before);
  }
}
