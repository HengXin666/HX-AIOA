import type { BridgeOpen } from "./bridge-open";
import type { Bridge, BridgeState } from "./store-schema";
import { OPEN } from "./store-schema";

// 回调即落定的那一下 (#22729): 回调首段时已知这一回合当场落定 (不盯, 或 final 且没附件要存), 盯梢 (watching) 只记内存 (开着的行表里改成 watching),
// 同一请求里接着落定时一条 UPDATE 直接写成 replied (改前 watching 与 replied 各一条)。别的写碰 ctx_bridge 前先补写 watching (同改前那条), 按 SQL 读出的行叠上内存那一版
const SET = (state: string) => `UPDATE ctx_bridge INDEXED BY ctx_bridge_gopen SET state = '${state}', reason = '', done = ?, turn = ? WHERE gid = ? AND ${OPEN} AND gateway = ? AND room = ? AND state = 'forwarded' AND at <= ? RETURNING *`;
const WATCHING = SET("watching");
const REPLIED = SET("replied");
type Held = { b: Bridge; now: number };
const keyOf = (gid: string, gateway: string, turn: string) => `${gid}|${gateway}|${turn}`;

export class BridgeHold {
  private readonly held = new Map<string, Held>();

  constructor(
    private readonly sql: SqlStorage,
    private readonly bo: BridgeOpen,
  ) {}

  /** b 那次回调落定成盯梢, 只改内存里开着的几行 (同改前 UPDATE 命中的: 同令牌同网关同群, 等回调, 不晚于 b)。 */
  hold(b: Bridge, state: BridgeState, now: number): void {
    const rows = this.bo.opens(now).filter((r) => r.gid === b.gid && r.gateway === b.gateway && r.room === b.room && r.state === "forwarded" && r.at <= b.at);
    this.bo.put(rows.map((r) => ({ ...r, state, reason: "", done: now, turn: b.mid })));
    this.held.set(keyOf(b.gid, b.gateway, b.mid), { b, now });
  }

  /** 这一回合记在内存就一条写成 replied, 交回落库后的行; 没记着返回 null。 */
  settle(gid: string, gateway: string, turn: string, now: number): SqlStorageCursor<Bridge> | null {
    const h = this.held.get(keyOf(gid, gateway, turn));
    if (!h) return null;
    this.held.delete(keyOf(gid, gateway, turn));
    return this.sql.exec<Bridge>(REPLIED, now, h.b.mid, h.b.gid, h.b.gateway, h.b.room, h.b.at);
  }

  /** 记着的全部补写成 watching (同改前), 每条落库后的行交给 wrote。 */
  flush(wrote: (cur: SqlStorageCursor<Bridge>) => void): void {
    if (!this.held.size) return;
    const list = [...this.held.values()];
    this.held.clear();
    for (const { b, now } of list) wrote(this.sql.exec<Bridge>(WATCHING, now, b.mid, b.gid, b.gateway, b.room, b.at));
  }

  /** 库里读出的行: 有记着的回合时换成内存里那一版。 */
  over(r: Bridge | undefined): Bridge | null {
    return r ? (this.held.size ? (this.bo.row(r.gid, r.seq) ?? r) : r) : null;
  }
}
