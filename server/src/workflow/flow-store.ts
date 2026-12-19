import { FLOW_RUN_OPEN, flowSpec, flowTriggerNode, type Flow, type FlowRun } from "@hx-aioa/protocol";

type BodyRow = { body: string };

const keywordOf = (f: Flow): string => {
  const t = flowTriggerNode(f.graph);
  const s = t ? flowSpec(t) : null;
  return s?.kind === "trigger" && s.mode === "keyword" ? s.keyword : "";
};

// 用户工作流 (#819): flow 一行一个工作流, flow_run 一行一次运行; 运行只在开始, 每个 Agent 步骤派出与落定, 停在确认, 落定时写
export class FlowStore {
  private made = false;
  // 每条群消息都要问本群有没有关键词触发的工作流: 按群缓存在内存, 改工作流时丢掉
  private readonly keywords = new Map<string, Flow[]>();
  constructor(private readonly raw: SqlStorage) {}

  // 建表推迟到第一次用: DO 每次唤醒都跑构造函数
  private get sql(): SqlStorage {
    if (!this.made) {
      this.raw.exec("CREATE TABLE IF NOT EXISTS flow (id TEXT PRIMARY KEY, owner TEXT NOT NULL, channel TEXT NOT NULL, enabled INTEGER NOT NULL, keyword TEXT NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID");
      this.raw.exec("CREATE INDEX IF NOT EXISTS flow_channel ON flow (channel)");
      this.raw.exec("CREATE INDEX IF NOT EXISTS flow_owner ON flow (owner)");
      this.raw.exec("CREATE TABLE IF NOT EXISTS flow_run (id TEXT PRIMARY KEY, flow TEXT NOT NULL, state TEXT NOT NULL, wait INTEGER NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID");
      this.raw.exec("CREATE INDEX IF NOT EXISTS flow_run_flow ON flow_run (flow, at)");
      // 每个桥接回合落定都按 @ 那条的 seq 问一次是不是工作流在等, 要走索引
      this.raw.exec("CREATE INDEX IF NOT EXISTS flow_run_wait ON flow_run (wait)");
      this.made = true;
    }
    return this.raw;
  }

  private rows<T>(q: string, ...args: (string | number)[]): T[] {
    return this.sql.exec<BodyRow>(q, ...args).toArray().map((r) => JSON.parse(r.body) as T);
  }

  flow(id: string): Flow | null {
    return this.rows<Flow>("SELECT body FROM flow WHERE id = ?", id)[0] ?? null;
  }

  inChannel(channel: string): Flow[] {
    return this.rows<Flow>("SELECT body FROM flow WHERE channel = ? ORDER BY updated DESC", channel);
  }

  ownedBy(uid: string): Flow[] {
    return this.rows<Flow>("SELECT body FROM flow WHERE owner = ? ORDER BY updated DESC", uid);
  }

  save(f: Flow): void {
    this.sql.exec(
      `INSERT INTO flow (id, owner, channel, enabled, keyword, updated, body) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET channel = excluded.channel, enabled = excluded.enabled, keyword = excluded.keyword, updated = excluded.updated, body = excluded.body`,
      f.id,
      f.owner,
      f.channel,
      f.enabled ? 1 : 0,
      keywordOf(f),
      f.updated,
      JSON.stringify(f),
    );
    this.keywords.clear();
  }

  remove(id: string): void {
    this.sql.exec("DELETE FROM flow_run WHERE flow = ?", id);
    this.sql.exec("DELETE FROM flow WHERE id = ?", id);
    this.keywords.clear();
  }

  /** 本群开着的关键词触发工作流 (内存缓存)。 */
  keywordFlows(channel: string): Flow[] {
    let list = this.keywords.get(channel);
    if (!list) this.keywords.set(channel, (list = this.rows<Flow>("SELECT body FROM flow WHERE channel = ? AND enabled = 1 AND keyword != ''", channel)));
    return list;
  }

  run(id: string): FlowRun | null {
    return this.rows<FlowRun>("SELECT body FROM flow_run WHERE id = ?", id)[0] ?? null;
  }

  runs(flow: string, limit: number): FlowRun[] {
    return this.rows<FlowRun>("SELECT body FROM flow_run WHERE flow = ? ORDER BY at DESC LIMIT ?", flow, limit);
  }

  /** 这个工作流还开着的运行 (同一时间只跑一次)。 */
  openRun(flow: string): FlowRun | null {
    return this.rows<FlowRun>(`SELECT body FROM flow_run WHERE flow = ? AND state IN (${FLOW_RUN_OPEN.map(() => "?").join(", ")}) LIMIT 1`, flow, ...FLOW_RUN_OPEN)[0] ?? null;
  }

  /** 在等群里第 seq 条那一回合落定的运行。 */
  waiting(seq: number): FlowRun | null {
    return seq > 0 ? (this.rows<FlowRun>("SELECT body FROM flow_run WHERE wait = ? LIMIT 1", seq)[0] ?? null) : null;
  }

  /** 新运行; 同 id 已有就不写。 */
  insert(r: FlowRun): boolean {
    return this.sql.exec("INSERT INTO flow_run (id, flow, state, wait, at, body) VALUES (?, ?, ?, 0, ?, ?) ON CONFLICT(id) DO NOTHING", r.id, r.flow, r.state, r.at, JSON.stringify(r)).rowsWritten > 0;
  }

  /** 写运行; from 给了只在库里还是那个状态与等待时写进 (并发的第二次拿到 false), wait 是接下来等的回合 (0 = 不等)。 */
  put(r: FlowRun, wait = 0, from?: { state: string; wait: number }): boolean {
    const set = "UPDATE flow_run SET state = ?, wait = ?, body = ? WHERE id = ?";
    const args = [r.state, wait, JSON.stringify(r), r.id];
    return (from ? this.sql.exec(`${set} AND state = ? AND wait = ?`, ...args, from.state, from.wait) : this.sql.exec(set, ...args)).rowsWritten > 0;
  }
}
