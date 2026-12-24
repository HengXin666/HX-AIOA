import type { Bridge } from "./store";

// 桥接转发行的瞬时字段只在内存 (#1350): live (上游动态) 每变一次都 UPDATE 一行, watching 时的 done (最近一条新回复) 每接一段回复一行;
// 读的地方 (排队位次, 在线状态 work.live, 回合开着没) 先盖内存再退回库里的值。休眠丢了: live 回到库里的 (多半是空), 下一轮盯梢再写;
// done 最多 SEEN_PERSIST_MS 落一次库, 丢的不超过这么久, 回合开着的判定 (最近回复后 31 分钟) 最多早这么久结束
export const SEEN_PERSIST_MS = 10 * 60_000;
// 内存表超过这么多行整个清掉 (只是瞬时字段, 清了退回库里的值)
const MEM_CAP = 2000;

const rowKey = (gid: string, seq: number) => `${gid}|${seq}`;
const turnKey = (gid: string, gateway: string, turn: string) => `${gid}|${gateway}|${turn}`;

export class BridgeMem {
  private readonly live = new Map<string, string>();
  private readonly seen = new Map<string, number>();
  // 这一回合的 done 上次落库的时刻 (本实例里)
  private readonly seenDb = new Map<string, number>();

  /** 转发行重写过 (库里 live 清空了): 丢掉内存里那一行的动态。 */
  reset(b: Pick<Bridge, "gid" | "seq">): void {
    this.live.delete(rowKey(b.gid, b.seq));
  }

  doing(b: Pick<Bridge, "gid" | "seq">, live: string): void {
    if (this.live.size > MEM_CAP) this.live.clear();
    this.live.set(rowKey(b.gid, b.seq), live);
  }

  /** 回调落定成盯梢 (库里 done 刚写成 now): 这一回合从 now 起算下次落库。 */
  watched(gid: string, gateway: string, turn: string, now: number): void {
    if (this.seenDb.size > MEM_CAP) this.seenDb.clear();
    this.seenDb.set(turnKey(gid, gateway, turn), now);
  }

  /** 接了一段新回复: 记进内存; 离上次落库够久 (或本实例还没落过) 返回 true, 调用方落一次库。 */
  saw(gid: string, gateway: string, turn: string, now: number): boolean {
    const k = turnKey(gid, gateway, turn);
    if (this.seen.size > MEM_CAP) this.seen.clear();
    this.seen.set(k, now);
    if (now - (this.seenDb.get(k) ?? -Infinity) < SEEN_PERSIST_MS) return false;
    this.seenDb.set(k, now);
    return true;
  }

  /** 盯梢停了: 这一回合的内存记录不用了。 */
  ended(gid: string, gateway: string, turn: string): void {
    const k = turnKey(gid, gateway, turn);
    this.seen.delete(k);
    this.seenDb.delete(k);
  }

  /** 读出的行盖上内存里的 live 与 done (盯梢中的取晚的)。 */
  over<T extends Bridge | null | undefined>(b: T): T {
    if (!b || (!this.live.size && !this.seen.size)) return b;
    const live = this.live.get(rowKey(b.gid, b.seq));
    const seen = b.state === "watching" ? this.seen.get(turnKey(b.gid, b.gateway, b.turn || b.mid)) : undefined;
    if (live === undefined && (seen === undefined || seen <= b.done)) return b;
    return { ...b, ...(live === undefined ? {} : { live }), ...(seen !== undefined && seen > b.done ? { done: seen } : {}) };
  }

  all(rows: Bridge[]): Bridge[] {
    return !this.live.size && !this.seen.size ? rows : rows.map((r) => this.over(r));
  }
}
