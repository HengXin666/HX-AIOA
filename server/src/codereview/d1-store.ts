import type { CrFinding, CrLedgerOp, CrRepo, CrRound, CrRoundNo, CrRoundState, CrRun, CrRunKey, CrRunState } from "@hx-aioa/protocol";
import { FINDING_T, REPO_T, REVIEW_SCHEMA, ROUND_T, RUN_T } from "./schema";
import type { CrRoundBrief, ReviewStore } from "./store";

type Arg = string | number | null;
type Row = Record<string, Arg>;
type Col<T> = keyof T & string;
type Table<T> = { name: string; cols: readonly Col<T>[]; key: readonly Col<T>[]; json?: readonly Col<T>[]; bool?: readonly Col<T>[] };

const RUN_KEY = ["uid", "repo", "number"] as const;
const REPO: Table<CrRepo> = { name: REPO_T, cols: ["uid", "repo", "enabled", "context", "rounds", "pool", "notes", "ignore", "updated"], key: ["uid", "repo"], json: ["ignore"], bool: ["enabled"] };
const RUN: Table<CrRun> = { name: RUN_T, cols: [...RUN_KEY, "state", "head", "base", "reviewed", "round", "replies", "misses", "due", "verdict", "summary", "updated"], key: RUN_KEY };
const ROUND: Table<CrRound> = {
  name: ROUND_T,
  cols: [...RUN_KEY, "n", "kind", "head", "prev", "base", "mode", "state", "grant", "gateway", "account", "project", "tries", "review", "meta", "at", "done"],
  key: [...RUN_KEY, "n"],
  json: ["meta"],
};
const FINDING: Table<CrFinding> = {
  name: FINDING_T,
  cols: [...RUN_KEY, "fp", "track", "path", "line", "side", "window", "severity", "title", "body", "status", "first", "last", "thread", "root", "url", "seen", "ours", "hint", "reason", "reopened"],
  key: [...RUN_KEY, "fp"],
  json: ["body"],
};
// meta 里只取评审 Agent 与两个条数, 走 (uid, at) 索引, 读的行数不超过 limit
const RECENT_ROUNDS = `SELECT uid, repo, number, n, state, at, coalesce(json_extract(meta, '$.agent'), '') AS agent, coalesce(json_array_length(meta, '$.submission.findings'), 0) AS found, (SELECT count(*) FROM json_each(meta, '$.submission.verdicts') WHERE json_extract(value, '$.verdict') = 'resolved') AS resolved FROM ${ROUND_T} WHERE uid = ? ORDER BY at DESC LIMIT ?`;
const OPEN_ROUND_STATES: readonly CrRoundState[] = ["dispatched", "submitted"];

function toRow<T>(t: Table<T>, v: T): Arg[] {
  return t.cols.map((c) => {
    const x = v[c] as unknown;
    if (t.json?.includes(c)) return x === null ? null : JSON.stringify(x);
    if (t.bool?.includes(c)) return x ? 1 : 0;
    return x as Arg;
  });
}

function fromRow<T>(t: Table<T>, r: Row): T {
  const out: Record<string, unknown> = {};
  for (const c of t.cols) out[c] = t.json?.includes(c) ? (r[c] === null ? null : JSON.parse(String(r[c]))) : t.bool?.includes(c) ? r[c] === 1 : r[c];
  return out as T;
}

// 列名一律加引号: grant, window 是 SQL 关键字
const q = (c: string) => `"${c}"`;
const list = (cols: readonly string[]) => cols.map(q).join(", ");
const marks = (n: number) => Array(n).fill("?").join(", ");
const keyWhere = <T>(t: Table<T>) => t.key.map((k) => `${q(k)} = ?`).join(" AND ");
const keyArgs = <T>(t: Table<T>, v: T) => t.key.map((k) => v[k] as Arg);
const runArgs = (k: CrRunKey): Arg[] => [k.uid, k.repo, k.number];
const insertIfAbsent = <T>(t: Table<T>) => `INSERT INTO ${t.name} (${list(t.cols)}) VALUES (${marks(t.cols.length)}) ON CONFLICT (${list(t.key)}) DO NOTHING`;
const upsert = <T>(t: Table<T>) => {
  const rest = t.cols.filter((c) => !t.key.includes(c));
  return `INSERT INTO ${t.name} (${list(t.cols)}) VALUES (${marks(t.cols.length)}) ON CONFLICT (${list(t.key)}) DO UPDATE SET ${rest.map((c) => `${q(c)} = excluded.${q(c)}`).join(", ")}`;
};
// 整条替换, 只在状态列等于期望值时生效
const replaceIf = <T>(t: Table<T>, ...cols: string[]) => `UPDATE ${t.name} SET ${t.cols.map((c) => `${q(c)} = ?`).join(", ")} WHERE ${keyWhere(t)}${cols.map((c) => ` AND ${q(c)} = ?`).join("")}`;

/** ReviewStore 的 D1 实现: 只绑插件自己的 REVIEW_DB; 表在 Hub init 建一次 (ready), 之后每个方法先等它。 */
export class D1ReviewStore implements ReviewStore {
  private init: Promise<void> | null = null;

  constructor(private readonly db: D1Database) {}

  /** 建表 (幂等); 失败时下次调用重来。 */
  ready(): Promise<void> {
    this.init ??= this.db
      .batch(REVIEW_SCHEMA.map((s) => this.db.prepare(s)))
      .then(() => undefined)
      .catch((e: unknown) => {
        this.init = null;
        throw e;
      });
    return this.init;
  }

  private stmt(sql: string, args: Arg[]): D1PreparedStatement {
    return this.db.prepare(sql).bind(...args);
  }

  private async all<T>(t: Table<T>, where: string, args: Arg[]): Promise<T[]> {
    await this.ready();
    const rows = (await this.stmt(`SELECT ${list(t.cols)} FROM ${t.name} WHERE ${where}`, args).all<Row>()).results;
    return rows.map((r) => fromRow(t, r));
  }

  private async one<T>(t: Table<T>, args: Arg[]): Promise<T | null> {
    return (await this.all(t, keyWhere(t), args))[0] ?? null;
  }

  private async write(sql: string, args: Arg[]): Promise<boolean> {
    await this.ready();
    return ((await this.stmt(sql, args).run()).meta.changes ?? 0) > 0;
  }

  repo(uid: string, repo: string): Promise<CrRepo | null> {
    return this.one(REPO, [uid, repo]);
  }

  repos(uid: string): Promise<CrRepo[]> {
    return this.all(REPO, "uid = ? ORDER BY repo", [uid]);
  }

  async saveRepo(r: CrRepo): Promise<void> {
    await this.write(upsert(REPO), toRow(REPO, r));
  }

  async dropRepo(uid: string, repo: string): Promise<void> {
    await this.write(`DELETE FROM ${REPO.name} WHERE ${keyWhere(REPO)}`, [uid, repo]);
  }

  run(k: CrRunKey): Promise<CrRun | null> {
    return this.one(RUN, runArgs(k));
  }

  putRun(r: CrRun, from: CrRunState | null): Promise<boolean> {
    if (from === null) return this.write(insertIfAbsent(RUN), toRow(RUN, r));
    return this.write(replaceIf(RUN, "state"), [...toRow(RUN, r), ...keyArgs(RUN, r), from]);
  }

  due(now: number): Promise<CrRun[]> {
    return this.all(RUN, "state = 'queued' AND due > 0 AND due <= ? ORDER BY due", [now]);
  }

  round(k: CrRunKey, n: CrRoundNo): Promise<CrRound | null> {
    return this.one(ROUND, [...runArgs(k), n]);
  }

  rounds(k: CrRunKey): Promise<CrRound[]> {
    return this.all(ROUND, "uid = ? AND repo = ? AND number = ? ORDER BY at", runArgs(k));
  }

  claimRound(r: CrRound): Promise<boolean> {
    return this.write(insertIfAbsent(ROUND), toRow(ROUND, r));
  }

  moveRound(r: CrRound, was: Pick<CrRound, "state" | "tries">): Promise<boolean> {
    return this.write(replaceIf(ROUND, "state", "tries"), [...toRow(ROUND, r), ...keyArgs(ROUND, r), was.state, was.tries]);
  }

  async roundByGrant(grant: string): Promise<CrRound | null> {
    return (await this.all(ROUND, `${q("grant")} = ?`, [grant]))[0] ?? null;
  }

  openRounds(): Promise<CrRound[]> {
    return this.all(ROUND, `state IN (${marks(OPEN_ROUND_STATES.length)})`, [...OPEN_ROUND_STATES]);
  }

  ledger(k: CrRunKey): Promise<CrFinding[]> {
    return this.all(FINDING, "uid = ? AND repo = ? AND number = ? ORDER BY first, fp", runArgs(k));
  }

  async applyLedger(k: CrRunKey, ops: CrLedgerOp[]): Promise<void> {
    if (!ops.length) return;
    await this.ready();
    const stmts = ops.map((op) => {
      const f = { ...op.finding, uid: k.uid, repo: k.repo, number: k.number };
      return op.kind === "add" ? this.stmt(insertIfAbsent(FINDING), toRow(FINDING, f)) : this.stmt(replaceIf(FINDING, "status"), [...toRow(FINDING, f), ...keyArgs(FINDING, f), op.from]);
    });
    await this.db.batch(stmts);
  }

  runs(uid: string, limit: number, before?: number): Promise<CrRun[]> {
    if (before === undefined) return this.all(RUN, "uid = ? ORDER BY updated DESC LIMIT ?", [uid, limit]);
    return this.all(RUN, "uid = ? AND updated < ? ORDER BY updated DESC LIMIT ?", [uid, before, limit]);
  }

  async recentRounds(uid: string, limit: number): Promise<CrRoundBrief[]> {
    await this.ready();
    return (await this.stmt(RECENT_ROUNDS, [uid, limit]).all<CrRoundBrief>()).results;
  }
}
