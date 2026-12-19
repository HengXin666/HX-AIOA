import { WF_CHANGES, type WfRun, type WfRunState } from "@hx-aioa/protocol";
import { WF_STATE_FAILED, WF_STATE_SETTLED, WF_STATE_STARTED } from "./constants";

type BodyRow = { body: string };
type CountRow = { n: number };

// 独立评审节点的运行记录 (#769): 一行一个 repo#pr@sha, 只在开始 (占位, 记下对话) 与落定 (结论, 去向) 时写
export class WfStore {
  private made = false;
  constructor(private readonly raw: SqlStorage) {}

  // 建表推迟到第一次用: DO 每次唤醒都跑构造函数, 评审一天才几次
  private get sql(): SqlStorage {
    if (!this.made) {
      this.raw.exec("CREATE TABLE IF NOT EXISTS wf_run (key TEXT PRIMARY KEY, repo TEXT NOT NULL, number INTEGER NOT NULL, state TEXT NOT NULL, gateway TEXT NOT NULL, account TEXT NOT NULL, project TEXT NOT NULL, verdict TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID");
      // 每条网关回复都按对话查一次是不是评审运行, 要走索引
      this.raw.exec("CREATE INDEX IF NOT EXISTS wf_run_session ON wf_run (gateway, account, project)");
      this.raw.exec("CREATE INDEX IF NOT EXISTS wf_run_pr ON wf_run (repo, number)");
      this.made = true;
    }
    return this.raw;
  }

  get(key: string): WfRun | null {
    const row = this.sql.exec<BodyRow>("SELECT body FROM wf_run WHERE key = ?", key).toArray()[0];
    return row ? (JSON.parse(row.body) as WfRun) : null;
  }

  /** 先占位再发: 新键或之前失败的键才写得进, 并发的第二次拿到 false。 */
  claim(run: WfRun): boolean {
    const s = run.session;
    return (
      this.sql.exec(
        `INSERT INTO wf_run (key, repo, number, state, gateway, account, project, verdict, at, body) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?)
         ON CONFLICT(key) DO UPDATE SET state = excluded.state, gateway = excluded.gateway, account = excluded.account, project = excluded.project, verdict = '', at = excluded.at, body = excluded.body WHERE wf_run.state = ?`,
        run.key,
        run.repo,
        run.number,
        run.state,
        s.gateway,
        s.accountId,
        s.projectId,
        run.at,
        JSON.stringify(run),
        WF_STATE_FAILED,
      ).rowsWritten > 0
    );
  }

  /** 这个对话上还没落定的评审运行。 */
  started(gateway: string, accountId: string, projectId: string): WfRun | null {
    const row = this.sql.exec<BodyRow>("SELECT body FROM wf_run WHERE gateway = ? AND account = ? AND project = ? AND state = ? LIMIT 1", gateway, accountId, projectId, WF_STATE_STARTED).toArray()[0];
    return row ? (JSON.parse(row.body) as WfRun) : null;
  }

  /** 记下新开的对话。 */
  bind(run: WfRun): boolean {
    return this.save(run, WF_STATE_STARTED);
  }

  /** 落定只成功一次 (只改 started 的行)。 */
  settle(run: WfRun): boolean {
    return this.save({ ...run, state: WF_STATE_SETTLED }, WF_STATE_STARTED);
  }

  routed(run: WfRun): boolean {
    return this.save(run, WF_STATE_SETTLED);
  }

  fail(run: WfRun, now: number): boolean {
    return this.save({ ...run, state: WF_STATE_FAILED, doneAt: now }, WF_STATE_STARTED);
  }

  /** 同一 PR 别的提交已落定为需改的次数。 */
  changes(repo: string, number: number, except: string): number {
    return this.sql.exec<CountRow>("SELECT COUNT(*) AS n FROM wf_run WHERE repo = ? AND number = ? AND verdict = ? AND key != ?", repo, number, WF_CHANGES, except).one().n;
  }

  /** 同一 PR 开过几次评审 (不算 except)。 */
  attempts(repo: string, number: number, except: string): number {
    return this.sql.exec<CountRow>("SELECT COUNT(*) AS n FROM wf_run WHERE repo = ? AND number = ? AND key != ?", repo, number, except).one().n;
  }

  /** since 之后开的评审数 (日上限); 每天最多几十行, 不另建索引。 */
  recent(since: number): number {
    return this.sql.exec<CountRow>("SELECT COUNT(*) AS n FROM wf_run WHERE at >= ?", since).one().n;
  }

  /** 最近的运行, 新的在前 (工作流页, #806)。 */
  list(limit: number): WfRun[] {
    return this.sql.exec<BodyRow>("SELECT body FROM wf_run ORDER BY at DESC LIMIT ?", limit).toArray().map((r) => JSON.parse(r.body) as WfRun);
  }

  private save(run: WfRun, from: WfRunState): boolean {
    const s = run.session;
    return this.sql.exec("UPDATE wf_run SET state = ?, gateway = ?, account = ?, project = ?, verdict = ?, body = ? WHERE key = ? AND state = ?", run.state, s.gateway, s.accountId, s.projectId, run.verdict ?? "", JSON.stringify(run), run.key, from).rowsWritten > 0;
  }
}
