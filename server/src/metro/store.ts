import type { MetroFix } from "@hx-aioa/protocol";
import type { Trip } from "./trips";

/**
 * 常用路线: A 到 B, 可选每天几点 (当地 "07:50") 在哪几天 ("12345" 周一到周五) 开始提醒;
 * wa / wb 是从出发地 (家, 公司) 走到 A 站 / B 站要几分钟, 用来算几点出门 (回程从 B 出发用 wb), 0 表示不算。
 */
export type CommuteRoute = { id: string; name: string; a: string; b: string; at: string; days: string; on: boolean; wa: number; wb: number };
/** 上一趟行程停在哪个站 (到达, 或上车后手动结束), 下一趟没有新鲜定位时据此判断在哪头。 */
export type LastEnd = { station: string; at: number };

type RouteRow = { id: string; name: string; a: string; b: string; at: string; days: string; on_: number; walk_a: number; walk_b: number };
const COLS = "id, name, a, b, at, days, on_, walk_a, walk_b";
const ofRow = (r: RouteRow): CommuteRoute => ({ id: r.id, name: r.name, a: r.a, b: r.b, at: r.at, days: r.days, on: r.on_ === 1, wa: r.walk_a ?? 0, wb: r.walk_b ?? 0 });

/**
 * 按账号存: 常用路线一行一条; 进行中的行程每个账号最多一趟 (JSON 一行); 最近位置一行。
 * 行程与位置只在阶段或校正变化时写, 每趟行程大约十来行写入。
 */
export class MetroStore {
  private ready = false;
  constructor(
    private readonly sql: SqlStorage,
    private readonly t: { routes: string; trip: string; fix: string; end: string },
  ) {}

  private init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.routes} (u TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, at TEXT NOT NULL, days TEXT NOT NULL, on_ INTEGER NOT NULL, PRIMARY KEY (u, id))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.trip} (u TEXT PRIMARY KEY, body TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.fix} (u TEXT PRIMARY KEY, body TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.end} (u TEXT PRIMARY KEY, body TEXT NOT NULL)`);
    // 1.3.0 加的步行分钟: 老表补列 (已有就跳过)
    const cols = new Set(this.sql.exec<{ name: string }>(`SELECT name FROM pragma_table_info('${this.t.routes}')`).toArray().map((c) => c.name));
    for (const c of ["walk_a", "walk_b"]) if (!cols.has(c)) this.sql.exec(`ALTER TABLE ${this.t.routes} ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  }

  routes(u: string): CommuteRoute[] {
    this.init();
    return this.sql
      .exec<RouteRow>(`SELECT ${COLS} FROM ${this.t.routes} WHERE u = ? ORDER BY id`, u)
      .toArray()
      .map(ofRow);
  }

  /** 全部账号里开着定时的路线 (排程用)。 */
  scheduled(): (CommuteRoute & { u: string })[] {
    this.init();
    return this.sql
      .exec<RouteRow & { u: string }>(`SELECT u, ${COLS} FROM ${this.t.routes} WHERE on_ = 1 AND at != ''`)
      .toArray()
      .map((r) => ({ u: r.u, ...ofRow(r) }));
  }

  route(u: string, id: string): CommuteRoute | null {
    return this.routes(u).find((r) => r.id === id) ?? null;
  }

  putRoute(u: string, r: CommuteRoute): void {
    this.init();
    this.sql.exec(
      `INSERT INTO ${this.t.routes} (u, ${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (u, id) DO UPDATE SET name = excluded.name, a = excluded.a, b = excluded.b, at = excluded.at, days = excluded.days, on_ = excluded.on_, walk_a = excluded.walk_a, walk_b = excluded.walk_b`,
      u, r.id, r.name, r.a, r.b, r.at, r.days, r.on ? 1 : 0, r.wa, r.wb,
    );
  }

  dropRoute(u: string, id: string): number {
    this.init();
    return this.sql.exec(`DELETE FROM ${this.t.routes} WHERE u = ? AND id = ?`, u, id).rowsWritten;
  }

  trip(u: string): Trip | null {
    this.init();
    const row = this.sql.exec<{ body: string }>(`SELECT body FROM ${this.t.trip} WHERE u = ?`, u).toArray()[0];
    return row ? (JSON.parse(row.body) as Trip) : null;
  }

  putTrip(u: string, t: Trip | null): void {
    this.init();
    if (t) this.sql.exec(`INSERT INTO ${this.t.trip} (u, body) VALUES (?, ?) ON CONFLICT (u) DO UPDATE SET body = excluded.body`, u, JSON.stringify(t));
    else this.sql.exec(`DELETE FROM ${this.t.trip} WHERE u = ?`, u);
  }

  fix(u: string): MetroFix | null {
    this.init();
    const row = this.sql.exec<{ body: string }>(`SELECT body FROM ${this.t.fix} WHERE u = ?`, u).toArray()[0];
    return row ? (JSON.parse(row.body) as MetroFix) : null;
  }

  putFix(u: string, f: MetroFix): void {
    this.init();
    this.sql.exec(`INSERT INTO ${this.t.fix} (u, body) VALUES (?, ?) ON CONFLICT (u) DO UPDATE SET body = excluded.body`, u, JSON.stringify(f));
  }

  lastEnd(u: string): LastEnd | null {
    this.init();
    const row = this.sql.exec<{ body: string }>(`SELECT body FROM ${this.t.end} WHERE u = ?`, u).toArray()[0];
    return row ? (JSON.parse(row.body) as LastEnd) : null;
  }

  putLastEnd(u: string, e: LastEnd): void {
    this.init();
    this.sql.exec(`INSERT INTO ${this.t.end} (u, body) VALUES (?, ?) ON CONFLICT (u) DO UPDATE SET body = excluded.body`, u, JSON.stringify(e));
  }

  purge(u: string): number {
    this.init();
    let n = 0;
    for (const t of [this.t.routes, this.t.trip, this.t.fix, this.t.end]) n += this.sql.exec(`DELETE FROM ${t} WHERE u = ?`, u).rowsWritten;
    return n;
  }
}
