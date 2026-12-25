import { WF_CHANGES, type WfRun, type WfRunState } from "@hx-aioa/protocol";
import { WF_RUN_T, WF_STATE_FAILED, WF_STATE_SETTLED, WF_STATE_STARTED } from "./constants";
import type { WorkflowD1 } from "./d1";

type BodyRow = { body: string };
type CountRow = { n: number };
// 不给日上限时: since 取最大, 窗口里 0 行, 总是放行
const NO_CAP = { since: Number.MAX_SAFE_INTEGER, max: 1 };

// 独立评审节点的运行记录 (#769): 存在插件自己的 D1 (#1440); 一行一个 repo#pr@sha, 只在开始 (占位, 记下对话) 与落定 (结论, 去向) 时写
export class WfStore {
  constructor(private readonly d: WorkflowD1) {}

  private async count(q: string, ...args: (string | number)[]): Promise<number> {
    return (await this.d.all<CountRow>(q, ...args))[0]?.n ?? 0;
  }

  async get(key: string): Promise<WfRun | null> {
    const row = (await this.d.all<BodyRow>(`SELECT body FROM ${WF_RUN_T} WHERE key = ?`, key))[0];
    return row ? (JSON.parse(row.body) as WfRun) : null;
  }

  /** 先占位再发: 新键或之前失败的键才写得进, 并发的第二次拿到 false; cap 给了还要 since 之后别的键不到 max 个 (日上限, 同一条语句判)。 */
  async claim(run: WfRun, cap: { since: number; max: number } = NO_CAP): Promise<boolean> {
    const s = run.session;
    const q = `INSERT INTO ${WF_RUN_T} (key, repo, number, state, gateway, account, project, verdict, at, body) SELECT ?, ?, ?, ?, ?, ?, ?, '', ?, ?
      WHERE (SELECT COUNT(*) FROM ${WF_RUN_T} WHERE at >= ? AND key != ?) < ?
      ON CONFLICT(key) DO UPDATE SET state = excluded.state, gateway = excluded.gateway, account = excluded.account, project = excluded.project, verdict = '', at = excluded.at, body = excluded.body WHERE ${WF_RUN_T}.state = ?`;
    return (await this.d.run(q, run.key, run.repo, run.number, run.state, s.gateway, s.accountId, s.projectId, run.at, JSON.stringify(run), cap.since, run.key, cap.max, WF_STATE_FAILED)) > 0;
  }

  /** 这个对话上还没落定的评审运行。 */
  async started(gateway: string, accountId: string, projectId: string): Promise<WfRun | null> {
    const row = (await this.d.all<BodyRow>(`SELECT body FROM ${WF_RUN_T} WHERE gateway = ? AND account = ? AND project = ? AND state = ? LIMIT 1`, gateway, accountId, projectId, WF_STATE_STARTED))[0];
    return row ? (JSON.parse(row.body) as WfRun) : null;
  }

  /** 记下新开的对话。 */
  bind(run: WfRun): Promise<boolean> {
    return this.save(run, WF_STATE_STARTED);
  }

  /** 落定只成功一次 (只改 started 的行)。 */
  settle(run: WfRun): Promise<boolean> {
    return this.save({ ...run, state: WF_STATE_SETTLED }, WF_STATE_STARTED);
  }

  routed(run: WfRun): Promise<boolean> {
    return this.save(run, WF_STATE_SETTLED);
  }

  fail(run: WfRun, now: number): Promise<boolean> {
    return this.save({ ...run, state: WF_STATE_FAILED, doneAt: now }, WF_STATE_STARTED);
  }

  /** 同一 PR 别的提交已落定为需改的次数。 */
  changes(repo: string, number: number, except: string): Promise<number> {
    return this.count(`SELECT COUNT(*) AS n FROM ${WF_RUN_T} WHERE repo = ? AND number = ? AND verdict = ? AND key != ?`, repo, number, WF_CHANGES, except);
  }

  /** 同一 PR 开过几次评审 (不算 except)。 */
  attempts(repo: string, number: number, except: string): Promise<number> {
    return this.count(`SELECT COUNT(*) AS n FROM ${WF_RUN_T} WHERE repo = ? AND number = ? AND key != ?`, repo, number, except);
  }

  /** since 之后开的评审数 (日上限); 每天最多几十行, 不另建索引。 */
  recent(since: number): Promise<number> {
    return this.count(`SELECT COUNT(*) AS n FROM ${WF_RUN_T} WHERE at >= ?`, since);
  }

  private async save(run: WfRun, from: WfRunState): Promise<boolean> {
    const s = run.session;
    return (await this.d.run(`UPDATE ${WF_RUN_T} SET state = ?, gateway = ?, account = ?, project = ?, verdict = ?, body = ? WHERE key = ? AND state = ?`, run.state, s.gateway, s.accountId, s.projectId, run.verdict ?? "", JSON.stringify(run), run.key, from)) > 0;
  }
}
