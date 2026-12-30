import type { TurnFacts } from "@hx-aioa/protocol";
import type { Bridge } from "./store";

// 桥接转发行的瞬时字段只在内存 (#1350): live (上游动态) 每变一次都 UPDATE 一行, watching 时的 done (最近一条新回复) 每接一段回复一行;
// 读的地方 (排队位次, 在线状态 work.live, 回合开着没) 先盖内存再退回库里的值。休眠丢了: live 回到库里的 (多半是空), 下一轮盯梢再写;
// done 最多 SEEN_PERSIST_MS 落一次库, 丢的不超过这么久, 回合开着的判定 (最近回复后 31 分钟) 最多早这么久结束
export const SEEN_PERSIST_MS = 10 * 60_000;
// 内存表超过这么多行整个清掉 (只是瞬时字段, 清了退回库里的值)
const MEM_CAP = 2000;

const rowKey = (gid: string, seq: number) => `${gid}|${seq}`;
const turnKey = (gid: string, gateway: string, turn: string) => `${gid}|${gateway}|${turn}`;
// 回合事实 (#2350, 协议 turnStateOf 的入参): beat 最近心跳, seg 已到段数, probe 最近一次问网关的结论, unsure 问不清忙闲 (#2403); 只在内存, 休眠丢了由下一轮盯梢再记
// pushed (#2403): 上次因盯梢心跳推在线状态帧的时刻, 隔够了才再推
export type TurnFactsMem = TurnFacts & { pushed?: number };
type TurnRef = Pick<Bridge, "gid" | "gateway" | "mid" | "turn">;
const factKey = (b: TurnRef) => turnKey(b.gid, b.gateway, b.turn || b.mid);

export class BridgeMem {
  private readonly live = new Map<string, string>();
  private readonly seen = new Map<string, number>();
  // 这一回合的 done 上次落库的时刻 (本实例里)
  private readonly seenDb = new Map<string, number>();
  private readonly facts = new Map<string, TurnFactsMem>();

  /** 记回合事实 (盯梢接上段, 取不到网关): 段数只增不减, 其余覆盖。 */
  fact(b: TurnRef, f: TurnFactsMem): void {
    if (this.facts.size > MEM_CAP) this.facts.clear();
    const was = this.facts.get(factKey(b)) ?? {};
    this.facts.set(factKey(b), { ...was, ...f, ...(f.seg !== undefined || was.seg !== undefined ? { seg: Math.max(f.seg ?? 0, was.seg ?? 0) } : {}) });
  }

  /** 这一回合记下的事实; 没记过为空对象。 */
  factsOf(b: TurnRef): TurnFactsMem {
    return this.facts.get(factKey(b)) ?? {};
  }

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
    this.facts.delete(k);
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

// 回合还开着: 等回调或盯梢中 (#2403 内存心跳只续这两种)
const workOpen = (r: Pick<Bridge, "state">): boolean => r.state === "forwarded" || r.state === "watching";

/**
 * 本群在线状态要算的转发行, 按令牌分 (#681): rows 是库里近 31 + 2 分钟的 (bridgeRoom); 网关说还在跑却久没新回复的回合 (#2403, 跑测试, 跑子任务)
 * 转发行的 done 早出了窗口, 盯梢记在内存的心跳还在窗口里 (晚于 lo) 就从 opens (开着的转发, 读内存) 补上, 不多读库。
 */
export function workRows(rows: readonly Bridge[], opens: readonly Bridge[], mem: BridgeMem, room: string, lo: number): Map<string, Bridge[]> {
  const by = new Map<string, Bridge[]>();
  const put = (r: Bridge) => by.set(r.gid, [...(by.get(r.gid) ?? []), r]);
  rows.forEach(put);
  for (const r of opens) if (r.room === room && workOpen(r) && (mem.factsOf(r).beat ?? 0) > lo && !by.get(r.gid)?.some((x) => x.seq === r.seq)) put(r);
  return by;
}

/** 切点 agent.mention.work 的 facts (#2403): 最新一回合还开着时盯梢记的心跳与问不清; 落定的不带 (停在落定那刻)。 */
export function workFacts(mem: BridgeMem, rows: readonly Bridge[]): TurnFacts {
  const top = rows.reduce<Bridge | null>((a, r) => (!a || r.at > a.at ? r : a), null);
  if (!top || !workOpen(top)) return {};
  const f = mem.factsOf(top);
  return { ...(f.beat ? { beat: f.beat } : {}), ...(f.unsure ? { unsure: f.unsure } : {}) };
}

// 各令牌送达过触发的群 (ctx_cause) 留内存 (#1718): 读防护 (任务群, 到期时刻) 每次外接读都要, 原来每次按令牌读表再逐条读 ev;
// 写点只有 CtxStore.noteCause (同一条 upsert 的规则) 与按令牌删; 没装的令牌第一次用时按主键前缀读一次
type Room = { room: string; seq: number };
const byRoom = (a: Room, b: Room) => (a.room < b.room ? -1 : a.room > b.room ? 1 : 0);

export class CauseMem {
  private readonly m = new Map<string, Room[]>();

  // extra (#23241): 只记在叠层 + VPS 的因果 (回执送达), 同群取 seq 大的
  constructor(private readonly sql: () => SqlStorage, private readonly extra: (gid: string) => readonly Room[] = () => []) {}

  /** 这把令牌的 ctx_cause 行, 按主键 (群) 排, 同读表; 叠层里的并进来。 */
  of(gid: string): readonly Room[] {
    let rows = this.m.get(gid);
    if (!rows) {
      rows = this.sql().exec<Room>("SELECT room, seq FROM ctx_cause WHERE gid = ?", gid).toArray().map((r) => ({ room: r.room, seq: r.seq }));
      for (const x of this.extra(gid)) {
        const cur = rows.find((r) => r.room === x.room);
        if (!cur) rows.push({ room: x.room, seq: x.seq });
        else if (x.seq > cur.seq) cur.seq = x.seq;
      }
      rows.sort(byRoom);
      this.m.set(gid, rows);
    }
    return rows;
  }

  /** 同 noteCause 的 upsert: 没有就加, 新 seq 更大才换; 没装的令牌不动 (下次读表就是新的)。 */
  note(gid: string, room: string, seq: number): void {
    const rows = this.m.get(gid);
    if (!rows) return;
    const cur = rows.find((r) => r.room === room);
    if (!cur) (rows.push({ room, seq }), rows.sort(byRoom));
    else if (seq > cur.seq) cur.seq = seq;
  }

  /** 删了这把令牌的行; 不给 gid 是不知道删了哪些, 全丢。 */
  drop(gid?: string): void {
    if (gid === undefined) this.m.clear();
    else this.m.delete(gid);
  }
}
