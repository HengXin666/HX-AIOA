import { FLOW_RUN_T, FLOW_T, WF_RUN_T } from "./constants";
import { migrateHubWorkflow, type WfMigrateReport } from "./migrate";

export type D1Arg = string | number;
export type D1Stmt = { sql: string; args: D1Arg[] };

// 列, 主键与索引同 Hub 旧表 (主键即表 WITHOUT ROWID)
export const WORKFLOW_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ${FLOW_T} (id TEXT PRIMARY KEY, owner TEXT NOT NULL, channel TEXT NOT NULL, enabled INTEGER NOT NULL, keyword TEXT NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS ${FLOW_T}_channel ON ${FLOW_T} (channel)`,
  `CREATE INDEX IF NOT EXISTS ${FLOW_T}_owner ON ${FLOW_T} (owner)`,
  `CREATE TABLE IF NOT EXISTS ${FLOW_RUN_T} (id TEXT PRIMARY KEY, flow TEXT NOT NULL, state TEXT NOT NULL, wait INTEGER NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS ${FLOW_RUN_T}_flow ON ${FLOW_RUN_T} (flow, at)`,
  // 每个桥接回合落定都按 @ 那条的 seq 问一次是不是工作流在等, 要走索引
  `CREATE INDEX IF NOT EXISTS ${FLOW_RUN_T}_wait ON ${FLOW_RUN_T} (wait)`,
  `CREATE TABLE IF NOT EXISTS ${WF_RUN_T} (key TEXT PRIMARY KEY, repo TEXT NOT NULL, number INTEGER NOT NULL, state TEXT NOT NULL, gateway TEXT NOT NULL, account TEXT NOT NULL, project TEXT NOT NULL, verdict TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID`,
  // 每条网关回复都按对话查一次是不是评审运行, 要走索引
  `CREATE INDEX IF NOT EXISTS ${WF_RUN_T}_session ON ${WF_RUN_T} (gateway, account, project)`,
  `CREATE INDEX IF NOT EXISTS ${WF_RUN_T}_pr ON ${WF_RUN_T} (repo, number)`,
];

/** 两个存储共用一份: 每个实例建一次表, 再等 Hub 旧表搬完 (只搬一次), 之后才读写。 */
export class WorkflowD1 {
  private ready: Promise<void> | null = null;
  migrated: WfMigrateReport | null = null;

  // hub 为 null (单测, 没有 Hub 库) 时不迁移
  constructor(
    readonly db: D1Database,
    private readonly hub: SqlStorage | null = null,
  ) {}

  ensure(): Promise<void> {
    this.ready ??= (async () => {
      await this.db.batch(WORKFLOW_SCHEMA.map((q) => this.db.prepare(q)));
      // 迁移失败不拦读写 (旧表留着, 隔 6 小时再搬)
      if (this.hub) this.migrated = await migrateHubWorkflow(this.hub, this.db).catch((e: unknown) => (console.error("工作流数据迁移到 D1 失败:", e), null));
    })().catch((e: unknown) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }

  async all<T>(sql: string, ...args: D1Arg[]): Promise<T[]> {
    await this.ensure();
    return (await this.db.prepare(sql).bind(...args).all<T>()).results;
  }

  /** 一条写语句, 回改了的行数 (条件更新靠它判成没成)。 */
  async run(sql: string, ...args: D1Arg[]): Promise<number> {
    await this.ensure();
    return (await this.db.prepare(sql).bind(...args).run()).meta.changes ?? 0;
  }

  /** 几条写在一个事务里。 */
  async batch(stmts: D1Stmt[]): Promise<void> {
    await this.ensure();
    await this.db.batch(stmts.map((s) => this.db.prepare(s.sql).bind(...s.args)));
  }
}
