import { FLOW_RUN_OPEN, flowSpec, flowTriggerNode, type Flow, type FlowRun } from "@hx-aioa/protocol";
import { FLOW_RUN_T, FLOW_T } from "./constants";
import type { D1Arg, WorkflowD1 } from "./d1";

type BodyRow = { body: string };

const keywordOf = (f: Flow): string => {
  const t = flowTriggerNode(f.graph);
  const s = t ? flowSpec(t) : null;
  return s?.kind === "trigger" && s.mode === "keyword" ? s.keyword : "";
};
const OPEN_IN = `state IN (${FLOW_RUN_OPEN.map(() => "?").join(", ")})`;

// 用户工作流 (#819): 存在插件自己的 D1 (#1440); 一行一个工作流, 一行一次运行; 运行只在开始, 每个 Agent 步骤派出与落定, 停在确认, 落定时写
export class FlowStore {
  // 每条群消息都要问本群有没有关键词触发的工作流: 按群缓存在内存, 改工作流时丢掉
  private readonly keywords = new Map<string, Flow[]>();
  // 读到一半工作流被改了, 读回来的不进缓存
  private gen = 0;
  constructor(private readonly d: WorkflowD1) {}

  private async rows<T>(q: string, ...args: D1Arg[]): Promise<T[]> {
    return (await this.d.all<BodyRow>(q, ...args)).map((r) => JSON.parse(r.body) as T);
  }

  private dirty(): void {
    this.gen++;
    this.keywords.clear();
  }

  async flow(id: string): Promise<Flow | null> {
    return (await this.rows<Flow>(`SELECT body FROM ${FLOW_T} WHERE id = ?`, id))[0] ?? null;
  }

  inChannel(channel: string): Promise<Flow[]> {
    return this.rows<Flow>(`SELECT body FROM ${FLOW_T} WHERE channel = ? ORDER BY updated DESC`, channel);
  }

  ownedBy(uid: string): Promise<Flow[]> {
    return this.rows<Flow>(`SELECT body FROM ${FLOW_T} WHERE owner = ? ORDER BY updated DESC`, uid);
  }

  async save(f: Flow): Promise<void> {
    await this.d.run(
      `INSERT INTO ${FLOW_T} (id, owner, channel, enabled, keyword, updated, body) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET channel = excluded.channel, enabled = excluded.enabled, keyword = excluded.keyword, updated = excluded.updated, body = excluded.body`,
      f.id,
      f.owner,
      f.channel,
      f.enabled ? 1 : 0,
      keywordOf(f),
      f.updated,
      JSON.stringify(f),
    );
    this.dirty();
  }

  async remove(id: string): Promise<void> {
    await this.d.batch([
      { sql: `DELETE FROM ${FLOW_RUN_T} WHERE flow = ?`, args: [id] },
      { sql: `DELETE FROM ${FLOW_T} WHERE id = ?`, args: [id] },
    ]);
    this.dirty();
  }

  /** 本群开着的关键词触发工作流 (内存缓存)。 */
  async keywordFlows(channel: string): Promise<Flow[]> {
    const hit = this.keywords.get(channel);
    if (hit) return hit;
    const gen = this.gen;
    const list = await this.rows<Flow>(`SELECT body FROM ${FLOW_T} WHERE channel = ? AND enabled = 1 AND keyword != ''`, channel);
    if (gen === this.gen) this.keywords.set(channel, list);
    return list;
  }

  async run(id: string): Promise<FlowRun | null> {
    return (await this.rows<FlowRun>(`SELECT body FROM ${FLOW_RUN_T} WHERE id = ?`, id))[0] ?? null;
  }

  runs(flow: string, limit: number): Promise<FlowRun[]> {
    return this.rows<FlowRun>(`SELECT body FROM ${FLOW_RUN_T} WHERE flow = ? ORDER BY at DESC LIMIT ?`, flow, limit);
  }

  /** 这个工作流还开着的运行 (同一时间只跑一次)。 */
  async openRun(flow: string): Promise<FlowRun | null> {
    return (await this.rows<FlowRun>(`SELECT body FROM ${FLOW_RUN_T} WHERE flow = ? AND ${OPEN_IN} LIMIT 1`, flow, ...FLOW_RUN_OPEN))[0] ?? null;
  }

  /** 在等群里第 seq 条那一回合落定的运行。 */
  async waiting(seq: number): Promise<FlowRun | null> {
    return seq > 0 ? ((await this.rows<FlowRun>(`SELECT body FROM ${FLOW_RUN_T} WHERE wait = ? LIMIT 1`, seq))[0] ?? null) : null;
  }

  /** 新运行; 同 id 已有, 或同一工作流还有开着的运行就不写 (一条语句判, 并发的第二次拿到 false)。 */
  async insert(r: FlowRun): Promise<boolean> {
    const q = `INSERT INTO ${FLOW_RUN_T} (id, flow, state, wait, at, body) SELECT ?, ?, ?, 0, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM ${FLOW_RUN_T} WHERE flow = ? AND ${OPEN_IN}) ON CONFLICT(id) DO NOTHING`;
    return (await this.d.run(q, r.id, r.flow, r.state, r.at, JSON.stringify(r), r.flow, ...FLOW_RUN_OPEN)) > 0;
  }

  /** 写运行; from 给了只在库里还是那个状态与等待时写进 (并发的第二次拿到 false), wait 是接下来等的回合 (0 = 不等)。 */
  async put(r: FlowRun, wait = 0, from?: { state: string; wait: number }): Promise<boolean> {
    const set = `UPDATE ${FLOW_RUN_T} SET state = ?, wait = ?, body = ? WHERE id = ?`;
    const args = [r.state, wait, JSON.stringify(r), r.id];
    return (await (from ? this.d.run(`${set} AND state = ? AND wait = ?`, ...args, from.state, from.wait) : this.d.run(set, ...args))) > 0;
  }
}
