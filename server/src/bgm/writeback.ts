import { BgmError } from "./client";
import { WB_BASE_MS, WB_INFLIGHT_MS, WB_MAX_MS, WB_MAX_TRIES, WB_SHOW_MS } from "./constants";

// 写回队列的状态: 待写本身在 pending / want / review / eps 四张表 (同一条目同一字段只留最新值), 这里按 (账号, 种类, 键) 记每条写到哪了

/** 种类: p 进度, w 收藏状态, r 评价 (键都是条目 id), e 单集 (键是章节 id)。 */
export type WbKind = "p" | "w" | "r" | "e";
/** wait 待写回 (到 next 自动重试), fail 写回失败 (不再自动试), auth 授权失效 (重新连接后续写), ok 已同步。 */
export type WbState = "wait" | "fail" | "auth" | "ok";
export type WbRow = { kind: WbKind; id: number; subject: number; state: WbState; tries: number; next: number; error: string; at: number };
export type WbDue = { u: string; kind: WbKind; id: number; subject: number };

const COLS = "kind, id, subject, state, tries, next, error, at";
const WAIT: WbState = "wait";

/** 第 tries 次失败后等多久: 15 秒起翻倍, 封顶 6 小时。 */
export const backoffOf = (tries: number) => Math.min(WB_BASE_MS * 2 ** Math.max(tries - 1, 0), WB_MAX_MS);

/** 一次失败归成哪种状态与下次时间: 401 等重新授权; 网络, 超时, 408, 5xx, 429 退避重试 (429 至少等 Retry-After); 别的 4xx 与试满次数算写回失败。 */
export function verdictOf(e: BgmError, tries: number, now: number): { state: WbState; next: number } {
  if (e.status === 401) return { state: "auth", next: 0 };
  const again = e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500;
  if (!again || tries >= WB_MAX_TRIES) return { state: "fail", next: 0 };
  return { state: WAIT, next: now + Math.max(backoffOf(tries), e.retryAfter) };
}

export class WriteBack {
  private ready = false;
  constructor(
    private readonly sql: SqlStorage,
    private readonly t: string,
    private readonly now: () => number,
  ) {}

  /** 建表 (#1751): 插件 schema 里调一次。 */
  init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t} (u TEXT NOT NULL, kind TEXT NOT NULL, id INTEGER NOT NULL, subject INTEGER NOT NULL, state TEXT NOT NULL, tries INTEGER NOT NULL, next INTEGER NOT NULL, error TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (u, kind, id))`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS ${this.t}_due ON ${this.t} (state, next)`);
  }

  private put(u: string, r: WbRow): void {
    this.init();
    this.sql.exec(
      `INSERT INTO ${this.t} (u, ${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (u, kind, id) DO UPDATE SET subject = excluded.subject, state = excluded.state, tries = excluded.tries, next = excluded.next, error = excluded.error, at = excluded.at`,
      u, r.kind, r.id, r.subject, r.state, r.tries, r.next, r.error, r.at,
    );
  }

  row(u: string, kind: WbKind, id: number): WbRow | null {
    this.init();
    return this.sql.exec<WbRow>(`SELECT ${COLS} FROM ${this.t} WHERE u = ? AND kind = ? AND id = ?`, u, kind, id).toArray()[0] ?? null;
  }

  /** 这个账号的全部状态 (已同步的只留 WB_SHOW_MS 内的), 按时间排。 */
  rows(u: string): WbRow[] {
    this.init();
    return this.sql.exec<WbRow>(`SELECT ${COLS} FROM ${this.t} WHERE u = ? AND (state != 'ok' OR at >= ?) ORDER BY at`, u, this.now() - WB_SHOW_MS).toArray();
  }

  /** 用户刚点 (或手动重试): 次数清零, 后台马上写; 那次落不了地时 WB_INFLIGHT_MS 后由闹钟或 cron 接手。 */
  queued(u: string, kind: WbKind, id: number, subject: number): void {
    const now = this.now();
    this.put(u, { kind, id, subject, state: WAIT, tries: 0, next: now + WB_INFLIGHT_MS, error: "", at: now });
  }

  ok(u: string, kind: WbKind, id: number, subject: number): void {
    this.put(u, { kind, id, subject, state: "ok", tries: 0, next: 0, error: "", at: this.now() });
  }

  /** 记一次失败, 返回新状态 (调用方按 next 排闹钟)。 */
  failed(u: string, kind: WbKind, id: number, subject: number, e: BgmError): WbRow {
    const now = this.now();
    const tries = (this.row(u, kind, id)?.tries ?? 0) + 1;
    const r: WbRow = { kind, id, subject, tries, error: e.message, at: now, ...verdictOf(e, tries, now) };
    this.put(u, r);
    return r;
  }

  /** 待写已不存在 (如条目没收藏, 集数不够): 状态一并删。 */
  drop(u: string, kind: WbKind, id: number): void {
    this.init();
    this.sql.exec(`DELETE FROM ${this.t} WHERE u = ? AND kind = ? AND id = ?`, u, kind, id);
  }

  /** 到点要重写的 (跨账号), 最早的先。 */
  due(limit: number): WbDue[] {
    this.init();
    return this.sql.exec<WbDue>(`SELECT u, kind, id, subject FROM ${this.t} WHERE state = 'wait' AND next <= ? ORDER BY next LIMIT ?`, this.now(), limit).toArray();
  }

  /** 最早的下次重试时刻; 没有待重试的是 null。 */
  earliest(): number | null {
    this.init();
    return this.sql.exec<{ n: number | null }>(`SELECT MIN(next) AS n FROM ${this.t} WHERE state = 'wait'`).one().n;
  }

  /** 不是 bgm 回的错 (如没连接, 程序错): 停自动重试, 等重新连接或手动重试。 */
  stop(u: string, d: { kind: WbKind; id: number; subject: number }, state: "auth" | "fail", error: string): void {
    const tries = this.row(u, d.kind, d.id)?.tries ?? 0;
    this.put(u, { ...d, state, tries, next: 0, error, at: this.now() });
  }

  /** 重新连接后: 等授权的改成马上重写。 */
  revive(u: string): number {
    this.init();
    return this.sql.exec(`UPDATE ${this.t} SET state = 'wait', tries = 0, next = ? WHERE u = ? AND state = 'auth'`, this.now(), u).rowsWritten;
  }

  /** 已同步且过了展示期的清掉。 */
  prune(): number {
    this.init();
    return this.sql.exec(`DELETE FROM ${this.t} WHERE state = 'ok' AND at < ?`, this.now() - WB_SHOW_MS).rowsWritten;
  }

  purge(u: string): number {
    this.init();
    return this.sql.exec(`DELETE FROM ${this.t} WHERE u = ?`, u).rowsWritten;
  }
}
