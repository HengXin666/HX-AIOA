import type { MetroFix } from "@hx-aioa/protocol";
import type { Trip } from "./trips";

/** 常用路线: A 到 B, 可选每天几点 (当地 "07:50") 在哪几天 ("12345" 周一到周五) 自动开始。 */
export type CommuteRoute = { id: string; name: string; a: string; b: string; at: string; days: string; on: boolean };

type RouteRow = { id: string; name: string; a: string; b: string; at: string; days: string; on_: number };

/**
 * 按账号存: 常用路线一行一条; 进行中的行程每个账号最多一趟 (JSON 一行); 最近位置一行。
 * 行程与位置只在阶段或校正变化时写, 每趟行程大约十来行写入。
 */
export class MetroStore {
  private ready = false;
  constructor(
    private readonly sql: SqlStorage,
    private readonly t: { routes: string; trip: string; fix: string },
  ) {}

  private init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.routes} (u TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, at TEXT NOT NULL, days TEXT NOT NULL, on_ INTEGER NOT NULL, PRIMARY KEY (u, id))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.trip} (u TEXT PRIMARY KEY, body TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.t.fix} (u TEXT PRIMARY KEY, body TEXT NOT NULL)`);
  }

  routes(u: string): CommuteRoute[] {
    this.init();
    return this.sql
      .exec<RouteRow>(`SELECT id, name, a, b, at, days, on_ FROM ${this.t.routes} WHERE u = ? ORDER BY id`, u)
      .toArray()
      .map((r) => ({ id: r.id, name: r.name, a: r.a, b: r.b, at: r.at, days: r.days, on: r.on_ === 1 }));
  }

  /** 全部账号里开着定时的路线 (排程用)。 */
  scheduled(): (CommuteRoute & { u: string })[] {
    this.init();
    return this.sql
      .exec<RouteRow & { u: string }>(`SELECT u, id, name, a, b, at, days, on_ FROM ${this.t.routes} WHERE on_ = 1 AND at != ''`)
      .toArray()
      .map((r) => ({ u: r.u, id: r.id, name: r.name, a: r.a, b: r.b, at: r.at, days: r.days, on: true }));
  }

  route(u: string, id: string): CommuteRoute | null {
    return this.routes(u).find((r) => r.id === id) ?? null;
  }

  putRoute(u: string, r: CommuteRoute): void {
    this.init();
    this.sql.exec(
      `INSERT INTO ${this.t.routes} (u, id, name, a, b, at, days, on_) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (u, id) DO UPDATE SET name = excluded.name, a = excluded.a, b = excluded.b, at = excluded.at, days = excluded.days, on_ = excluded.on_`,
      u, r.id, r.name, r.a, r.b, r.at, r.days, r.on ? 1 : 0,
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

  purge(u: string): number {
    this.init();
    let n = 0;
    for (const t of [this.t.routes, this.t.trip, this.t.fix]) n += this.sql.exec(`DELETE FROM ${t} WHERE u = ?`, u).rowsWritten;
    return n;
  }
}
