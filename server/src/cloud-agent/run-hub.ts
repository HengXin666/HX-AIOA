import { ensureColumns } from "../schema";
import { pruneBatch } from "../sql-meter";

/** 一次发送的回合派生态 (#1439): 发出的那条, 完成情况, 回复与归档; Hub 表与 hxoad 存的都是这一形状。 */
export type RunRow = {
  gateway: string;
  messageId: string;
  agentId: string;
  agentName?: string;
  accountId?: string;
  projectId?: string;
  text: string;
  at: number;
  status: string;
  doneAt?: number;
  error?: string;
  replyId?: string;
  archived?: string;
  // 回调带 final 字段 (逐条回调的网关, #756) 的时刻: 后续回复都会回调, 落定后不用再取会话; 随回合行落后端, DO 回收后不丢
  pushed?: number;
};
/** 切点 cloud-agent.runs.store 的入参: put 整行覆盖写, get 取一条, list 按接入取 since 以来新的在前, drop 删这些接入的全部。 */
export type RunsIn = { uid: string } & ({ op: "put"; rows: RunRow[] } | { op: "get"; gateway: string; messageId: string } | { op: "list"; gateway: string; since: number; limit: number } | { op: "drop"; gateways: string[] });
/** by 是这次谁存的 (hxoad 连接 id; Hub 表不带), rows 是读到 / 删掉的行。 */
export type RunsOut = { by?: string; rows?: RunRow[] };
export type RunsVia = (x: RunsIn) => Promise<RunsOut>;

// 发送记录留一周, 每天的清理 cron 删 Hub 表的; hxoad 按同样的 ttl 自己过期 (#1043 #1439)
export const KEEP_MS = 7 * 24 * 60 * 60_000;
/** 发送表按 (接入, 时间) 的索引名 (#1043)。 */
export const sentAtIndex = (sentTable: string) => `${sentTable}_gat`;

type SqlRow = { gateway: string; message_id: string; agent_id: string; agent_name: string | null; account_id: string | null; project_id: string | null; text: string; at: number; status: string; done_at: number | null; error: string | null; reply_id: string | null; archived: string | null; pushed: number | null };
// 发送登记表后加的列: 回调把完成情况写回来, 页面据此显示进行中
const SENT_COLUMNS: Array<[string, string]> = [
  ["status", "TEXT NOT NULL DEFAULT 'running'"],
  ["done_at", "INTEGER"],
  ["error", "TEXT"],
  ["reply_id", "TEXT"],
  // 归档过的回复 id (#1360, 回调去重不落库后防 DO 回收后重复归档)
  ["archived", "TEXT"],
  // 逐条回调的网关的发送 (#1700): 落定后不再每分钟跟进
  ["pushed", "INTEGER"],
];
// 覆盖写时可变的列 (主键与 at 以外); at 在索引里, 单独只在变了时写, 免得每次落定都改两条索引
const MUTABLE = ["agent_id", "agent_name", "account_id", "project_id", "text", "status", "done_at", "error", "reply_id", "archived", "pushed"];
const COLS = `gateway, message_id, ${MUTABLE.slice(0, 5).join(", ")}, at, ${MUTABLE.slice(5).join(", ")}`;
const SET = MUTABLE.map((c) => `${c} = excluded.${c}`).join(", ");
// 内容没变不写 (迁移失败重放时同样的行写 0 行)
const CHANGED = MUTABLE.map((c) => `${c} IS NOT excluded.${c}`).join(" OR ");

// n 个绑定占位 (只用于一个账号的几条接入与一行的列)
const marks = (n: number) => Array(n).fill("?").join(", ");
const opt = <K extends string, V>(k: K, v: V | null | undefined): { [P in K]?: V } => (v === null || v === undefined ? {} : ({ [k]: v } as { [P in K]?: V }));
const toRow = (r: SqlRow): RunRow => ({
  gateway: r.gateway,
  messageId: r.message_id,
  agentId: r.agent_id,
  ...opt("agentName", r.agent_name),
  ...opt("accountId", r.account_id),
  ...opt("projectId", r.project_id),
  text: r.text,
  at: r.at,
  status: r.status,
  ...opt("doneAt", r.done_at),
  ...opt("error", r.error),
  ...opt("replyId", r.reply_id),
  ...opt("archived", r.archived),
  ...opt("pushed", r.pushed),
});
const s = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const n = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** 后端读回的值 (hxoad 存的 JSON) 按 RunRow 收一遍; 缺主键, 时间或状态的不认。 */
export function runRowOf(v: unknown): RunRow | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const [gateway, messageId, text, status, at] = [s(o.gateway), s(o.messageId), s(o.text), s(o.status), n(o.at)];
  if (!gateway || !messageId || text === undefined || !status || at === undefined) return null;
  return { gateway, messageId, agentId: s(o.agentId) ?? "", ...opt("agentName", s(o.agentName)), ...opt("accountId", s(o.accountId)), ...opt("projectId", s(o.projectId)), text, at, status, ...opt("doneAt", n(o.doneAt)), ...opt("error", s(o.error)), ...opt("replyId", s(o.replyId)), ...opt("archived", s(o.archived)), ...opt("pushed", n(o.pushed)) };
}

/**
 * 切点 cloud-agent.runs.store 的 core: Hub 的发送表 (同表同列同索引, #1043 #1360); 没接 hxoad 的账号与自建用户照旧存这里。
 * 投递表 #1360 起不再写 (去重在内存), 建它时一并删掉。
 */
export class HubRuns {
  constructor(
    private readonly sql: SqlStorage,
    readonly table: string,
    deliveryTable: string,
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS ${table} (gateway TEXT NOT NULL, message_id TEXT NOT NULL, agent_id TEXT NOT NULL DEFAULT '', agent_name TEXT, account_id TEXT, project_id TEXT, text TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (gateway, message_id))`);
    ensureColumns(sql, table, SENT_COLUMNS);
    // 按接入按时间取 (#1043): 最近 24 小时列表只读 24 小时内的; 只按时间 (#1416): 唤醒与每次跟进先取近 31 分钟发的, 空闲时一行不读
    sql.exec(`CREATE INDEX IF NOT EXISTS ${sentAtIndex(table)} ON ${table} (gateway, at)`);
    sql.exec(`CREATE INDEX IF NOT EXISTS ${table}_at ON ${table} (at)`);
    sql.exec(`DROP TABLE IF EXISTS ${deliveryTable}`);
  }

  // 不 await 任何东西: 没有切面时与直接写库同一拍落下
  readonly via: RunsVia = async (x) => {
    if (x.op === "put") {
      for (const r of x.rows) this.put(r);
      return {};
    }
    if (x.op === "get") return { rows: this.sql.exec<SqlRow>(`SELECT ${COLS} FROM ${this.table} WHERE gateway = ? AND message_id = ?`, x.gateway, x.messageId).toArray().map(toRow) };
    if (x.op === "list") return { rows: this.sql.exec<SqlRow>(`SELECT ${COLS} FROM ${this.table} INDEXED BY ${sentAtIndex(this.table)} WHERE gateway = ? AND at >= ? ORDER BY at DESC LIMIT ?`, x.gateway, x.since, x.limit).toArray().map(toRow) };
    if (!x.gateways.length) return { rows: [] };
    return { rows: this.sql.exec<SqlRow>(`DELETE FROM ${this.table} WHERE gateway IN (${marks(x.gateways.length)}) RETURNING ${COLS}`, ...x.gateways).toArray().map(toRow) };
  };

  private put(r: RunRow): void {
    const vals = [r.agentId, r.agentName ?? null, r.accountId ?? null, r.projectId ?? null, r.text, r.status, r.doneAt ?? null, r.error ?? null, r.replyId ?? null, r.archived ?? null, r.pushed ?? null];
    this.sql.exec(`INSERT INTO ${this.table} (${COLS}) VALUES (${marks(MUTABLE.length + 3)}) ON CONFLICT (gateway, message_id) DO UPDATE SET ${SET} WHERE ${CHANGED}`, r.gateway, r.messageId, ...vals.slice(0, 5), r.at, ...vals.slice(5));
    this.sql.exec(`UPDATE ${this.table} SET at = ? WHERE gateway = ? AND message_id = ? AND at != ?`, r.at, r.gateway, r.messageId, r.at);
  }

  /** 这些接入 cut 以来最早的至多 limit 行 (存量迁移, #1439; 分批 #1470)。 */
  since(gateways: string[], cut: number, limit: number): RunRow[] {
    if (!gateways.length) return [];
    return this.sql.exec<SqlRow>(`SELECT ${COLS} FROM ${this.table} INDEXED BY ${sentAtIndex(this.table)} WHERE gateway IN (${marks(gateways.length)}) AND at >= ? ORDER BY at LIMIT ?`, ...gateways, cut, limit).toArray().map(toRow);
  }

  /** 迁走后按主键删掉这一批 (#1470: 只删搬成了的那几行, 不再按条件整批删)。 */
  removeRows(rows: RunRow[]): number {
    let n = 0;
    for (const r of rows) n += this.sql.exec(`DELETE FROM ${this.table} WHERE gateway = ? AND message_id = ?`, r.gateway, r.messageId).rowsWritten;
    return n;
  }

  /** 定时清理: 删 cut 之前的, 一次最多 limit 行 (全部账号一起, #1470)。 */
  prune(cut: number, limit: number): number {
    return pruneBatch(this.sql, this.table, "at < ?", [cut], limit);
  }
}
