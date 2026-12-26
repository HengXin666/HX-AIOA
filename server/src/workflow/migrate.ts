import { hasTable } from "../schema";
import { FLOW_RUN_T, FLOW_T, WF_RUN_T } from "./constants";
import type { D1Arg } from "./d1";

// Hub 里旧的工作流表 (flow / flow_run / wf_run) 一次性搬进 D1, 全部写成功才删 Hub 的表; Hub 上已没有旧表时只读 3 次 pragma, 一行不写
export type WfMigrateReport = { hubRead: number; flows: number; runs: number; wfRuns: number; d1Statements: number };

// 每次 batch 最多几条, 最多多少字节; 一行一条, 值全走绑定参数 (正文可到几十 KB, D1 单条 SQL 文本上限 100 KB, 绑定参数上限 100 个)
const BATCH = 20;
const BATCH_BYTES = 512_000;
const enc = new TextEncoder();
// 迁移失败的时间记在 Hub ev_meta, 6 小时内不再重读旧表
export const WF_FAIL_KEY = "wf_d1_migrate_fail";
const RETRY_MS = 6 * 3_600_000;

// 旧表 → D1 表, 列一一对应
const MOVES = [
  { from: "flow", to: FLOW_T, cols: ["id", "owner", "channel", "enabled", "keyword", "updated", "body"] },
  { from: "flow_run", to: FLOW_RUN_T, cols: ["id", "flow", "state", "wait", "at", "body"] },
  { from: "wf_run", to: WF_RUN_T, cols: ["key", "repo", "number", "state", "gateway", "account", "project", "verdict", "at", "body"] },
] as const;

/** Hub 上还有没搬的旧工作流表 (#1751 启动迁移判完成用)。 */
export const hubWorkflowLeft = (sql: SqlStorage): boolean => MOVES.some((m) => hasTable(sql, m.from));

/** 有旧表就搬: 按主键 upsert 可重跑; 中途出错不删旧表, 记失败标记再抛出。重跑时旧表已删, 回 null。 */
export async function migrateHubWorkflow(sql: SqlStorage, db: D1Database, now = Date.now()): Promise<WfMigrateReport | null> {
  const have = MOVES.filter((m) => hasTable(sql, m.from));
  if (!have.length) return null;
  const meta = hasTable(sql, "ev_meta");
  const failed = meta ? (sql.exec<{ v: number }>("SELECT v FROM ev_meta WHERE k = ?", WF_FAIL_KEY).toArray()[0]?.v ?? 0) : 0;
  if (now - failed < RETRY_MS) return null;
  try {
    const counts = new Map<string, number>();
    const stmts: D1PreparedStatement[] = [];
    const sizes: number[] = [];
    for (const m of have) {
      const rows = sql.exec<Record<string, D1Arg>>(`SELECT ${m.cols.join(", ")} FROM ${m.from}`).toArray();
      counts.set(m.from, rows.length);
      // 首列是主键, 其余列整行覆盖, 同原先的整行替换
      const [pk, ...rest] = m.cols;
      const q = `INSERT INTO ${m.to} (${m.cols.join(", ")}) VALUES (${m.cols.map(() => "?").join(", ")}) ON CONFLICT (${pk}) DO UPDATE SET ${rest.map((c) => `${c} = excluded.${c}`).join(", ")}`;
      for (const r of rows) {
        const args = m.cols.map((c) => r[c]!);
        stmts.push(db.prepare(q).bind(...args));
        sizes.push(args.reduce<number>((n, a) => n + enc.encode(String(a)).length, 0));
      }
    }
    for (let i = 0; i < stmts.length; ) {
      let j = i + 1;
      for (let bytes = sizes[i]!; j < stmts.length && j - i < BATCH && bytes + sizes[j]! <= BATCH_BYTES; j++) bytes += sizes[j]!;
      await db.batch(stmts.slice(i, j));
      i = j;
    }
    for (const m of have) sql.exec(`DROP TABLE IF EXISTS ${m.from}`);
    if (failed) sql.exec("DELETE FROM ev_meta WHERE k = ?", WF_FAIL_KEY);
    const n = (t: string) => counts.get(t) ?? 0;
    return { hubRead: stmts.length, flows: n("flow"), runs: n("flow_run"), wfRuns: n("wf_run"), d1Statements: stmts.length };
  } catch (e) {
    if (meta) sql.exec("INSERT INTO ev_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", WF_FAIL_KEY, now);
    throw e;
  }
}
