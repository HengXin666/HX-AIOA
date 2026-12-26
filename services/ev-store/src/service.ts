import { EventStore } from "../../../server/src/store";
import { EV_CORE, EV_WRITES } from "../../../server/src/store-ev-core";
import type { EvPoints } from "../../../server/src/store-ev";
import { StatLog } from "../../../server/src/store-stat";
import type { EvCall, EvResult } from "../../../server/src/ev-vps/wire";
import { FILL_COLS, type FillRow } from "../../../server/src/store-fill";

export type Db = { sql: SqlStorage; tx: (fn: () => void) => void };
type Slot = { db: Db; store: EventStore; log: StatLog };

const isPoint = (p: string): p is keyof EvPoints => Object.hasOwn(EV_CORE, p);

/** 每个 Hub 实例一个库 (主 Hub 与子号 Hub 各自的 ev), 本体是服务端的 EventStore, 切点答法查 EV_CORE 表, 与 Hub 里的 core: 同一份代码。 */
export class EvService {
  private readonly slots = new Map<string, Slot>();
  constructor(private readonly open: (hub: string) => Db) {}

  private slot(hub: string, fresh = false): Slot {
    let s = this.slots.get(hub);
    if (!s || fresh) {
      const db = s?.db ?? this.open(hub);
      const log = new StatLog();
      const store = new EventStore(db.sql, db.tx);
      store.topicStat = log;
      this.slots.set(hub, (s = { db, store, log }));
    }
    return s;
  }

  static known(point: string): boolean {
    return isPoint(point);
  }

  /** 按先后跑一串切点; 写带 min 时先把取号下界抬到 min 之后 (Hub 见过的最大号, 降级期 CF 发的号不会被重用)。 */
  async call(hub: string, calls: readonly EvCall[]): Promise<EvResult[]> {
    const s = this.slot(hub);
    const out: EvResult[] = [];
    for (const c of calls) {
      if (!isPoint(c.point)) {
        out.push({ err: `不认识的切点 ${c.point}` });
        continue;
      }
      try {
        if (c.min && EV_WRITES.has(c.point)) s.store.raise(c.min);
        const r = await (EV_CORE[c.point] as (st: EventStore, x: unknown) => unknown)(s.store, c.in);
        const stat = s.log.drain();
        out.push(stat.length ? { out: r, stat } : { out: r });
      } catch (e) {
        s.log.drain();
        out.push({ err: e instanceof Error ? e.message : String(e) });
      }
    }
    return out;
  }

  /** 回灌降级期落在 CF 的行 (按原 seq 与 rev 整行插): 本库同 id 已有更新版 (seq 更大) 的跳过, 旧版换掉; 幂等。插完内存态 (尾巴, 游标头) 重建。 */
  fill(hub: string, rows: readonly FillRow[]): { filled: number; seq: number } {
    const s = this.slot(hub);
    let filled = 0;
    s.db.tx(() => {
      for (const r of rows) {
        const have = s.db.sql.exec<{ seq: number }>("SELECT seq FROM ev WHERE id = ? OR seq = ?", r.id, r.seq).toArray();
        if (have.some((h) => h.seq >= r.seq)) continue;
        if (have.length) s.db.sql.exec("DELETE FROM ev WHERE id = ?", r.id);
        s.db.sql.exec(`INSERT INTO ev (${FILL_COLS.join(", ")}) VALUES (${FILL_COLS.map(() => "?").join(", ")})`, ...FILL_COLS.map((k) => r[k]));
        filled += 1;
      }
      const top = rows.reduce((m, r) => Math.max(m, r.seq, r.rev ?? 0), 0);
      if (top) s.db.sql.exec("UPDATE sqlite_sequence SET seq = ? WHERE name = 'ev' AND seq < ?", top, top);
    });
    return { filled, seq: this.slot(hub, filled > 0).store.head() };
  }

  head(hub: string): number {
    return this.slot(hub).store.head();
  }
}
