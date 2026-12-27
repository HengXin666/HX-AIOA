import type { CfRW, CfSqlHour, CfSqlWho } from "@hx-aioa/protocol";
import type { Principal } from "./core";
import { meterCall } from "./sql-meter-day";
import { WRITE_W } from "./sql-meter-hours";

// SQL 计量按 "谁" 分账 (#1519): 鉴权那一刻定下是哪把外接令牌, 哪个 Agent key, 哪个子号或主人, 之后这个入口的读写同时记在它名下。
// 原来的 入口+语句 行一行不动 (账单口径不变), 这里是另一份投影, 跟当天那份落同一行 KV, 不新增落库。
const HOUR_MS = 3_600_000;
// 当天最多记这么多个 "谁", 再多并进其他; 每个 "谁" 留读写最重的几个入口; 小时桶每小时最多这么多个
const WHO_MAX = 100;
const TOP_KEEP = 5;
const HOUR_WHO_MAX = 16;
const ENT_MAX = 40;
export const WHO_OTHER = "其他";
export const WHO_SYSTEM = "";
export const WHO_OWNER = "owner";

type Acc = { n: number; r: number; w: number; ms: number; ent: Map<string, CfRW> };
type Call = { who?: string; entry?: string };
// 读副本回落入口 (#2033): 这类入口按谁记次数, 拆得到哪把令牌在回落
const FALL = " · 回落 ";

const heavy = (x: CfRW) => x.r + WRITE_W * x.w;
const fresh = (): Acc => ({ n: 0, r: 0, w: 0, ms: 0, ent: new Map() });

/** 内存里的这一批: 并进当天那份时清空。 */
export class WhoTally {
  // 当前入口鉴权到的 "谁"; 游标创建时捕获, 并发入口交错也不串
  cur = WHO_SYSTEM;
  private readonly names = new Map<string, string>();
  private acc = new Map<string, Acc>();
  private falls = new Map<string, Map<string, number>>();

  private of(who: string): Acc {
    let a = this.acc.get(who);
    if (!a) this.acc.set(who, (a = fresh()));
    return a;
  }

  /** 进入一个入口: 先算在系统名下, 鉴权后 as 再挪过去。 */
  enter(): void {
    this.cur = WHO_SYSTEM;
    this.of(WHO_SYSTEM).n += 1;
  }

  /** 这次读写算谁的 (#1639): 跟着当前调用 (AsyncLocalStorage) 走, 并发入口交错不串; 不在调用里用最近一次鉴权。 */
  now(): string {
    const c = meterCall() as Call | undefined;
    return c ? (c.who ?? WHO_SYSTEM) : this.cur;
  }

  /** 鉴权到 who (name 是令牌名 / key 名, 有才记): 这次调用的次数与之后的读写都归它; 在调用里时改的是当前调用, 不是最近进入的那个。 */
  as(who: string, name: string | undefined, last: Call | null): void {
    const call = (meterCall() as Call | undefined) ?? last;
    if (name) this.names.set(who, name);
    const was = call ? (call.who ?? WHO_SYSTEM) : this.cur;
    this.cur = who;
    if (call) call.who = who;
    if (who === was) return;
    const from = this.of(was);
    if (from.n > 0) from.n -= 1;
    this.of(who).n += 1;
  }

  add(who: string, entry: string, r: number, w: number): void {
    if (!r && !w) return;
    const a = this.of(who);
    a.r += r;
    a.w += w;
    const e = a.ent.get(entry) ?? (a.ent.size < ENT_MAX ? a.ent.set(entry, { r: 0, w: 0 }).get(entry) : a.ent.get(WHO_OTHER) ?? a.ent.set(WHO_OTHER, { r: 0, w: 0 }).get(WHO_OTHER));
    e!.r += r;
    e!.w += w;
  }

  ms(call: Call, ms: number): void {
    if (ms > 0) this.of(call.who ?? WHO_SYSTEM).ms += ms;
    if (!call.entry?.includes(FALL)) return;
    const m = this.falls.get(call.entry) ?? this.falls.set(call.entry, new Map()).get(call.entry)!;
    m.set(call.who ?? WHO_SYSTEM, (m.get(call.who ?? WHO_SYSTEM) ?? 0) + 1);
  }

  /** 并进当天那份的 byWho 与当前小时桶的 who, 然后清空。 */
  into(day: Record<string, CfSqlWho>, hours: Record<string, CfSqlHour> | undefined, now: number): Record<string, CfSqlWho> {
    const hour = hours?.[Math.floor(now / HOUR_MS) * HOUR_MS];
    for (const [who, a] of this.acc) {
      if (!a.n && !a.r && !a.w && !a.ms) continue;
      const k = day[who] || Object.keys(day).length < WHO_MAX ? who : WHO_OTHER;
      const o = (day[k] ??= { n: 0, r: 0, w: 0, ms: 0, top: [] });
      o.n += a.n;
      o.r += a.r;
      o.w += a.w;
      o.ms += a.ms;
      const name = k === who ? this.names.get(who) : undefined;
      if (name) o.name = name;
      o.top = topWith(o.top, a.ent);
      if (hour && (a.r || a.w)) {
        const hw = (hour.who ??= {});
        const hk = hw[who] || Object.keys(hw).length < HOUR_WHO_MAX ? who : WHO_OTHER;
        const h = (hw[hk] ??= { r: 0, w: 0 });
        h.r += a.r;
        h.w += a.w;
      }
    }
    if (hour) for (const [entry, m] of this.falls) {
      const f = (hour.fall ??= {});
      const ek = f[entry] || Object.keys(f).length < ENT_MAX ? entry : WHO_OTHER;
      const o = (f[ek] ??= {});
      for (const [who, n] of m) {
        const k = o[who] !== undefined || Object.keys(o).length < HOUR_WHO_MAX ? who : WHO_OTHER;
        o[k] = (o[k] ?? 0) + n;
      }
    }
    this.acc = new Map();
    this.falls = new Map();
    return day;
  }
}

/** 最重入口并上这一批, 留前 TOP_KEEP 个 (挤出去的不再回来, 是近似)。 */
function topWith(top: CfSqlWho["top"], ent: Map<string, CfRW>): CfSqlWho["top"] {
  const m = new Map(top.map((t) => [t.entry, { ...t }]));
  for (const [entry, x] of ent) {
    const o = m.get(entry) ?? m.set(entry, { entry, r: 0, w: 0 }).get(entry)!;
    o.r += x.r;
    o.w += x.w;
  }
  return [...m.values()].sort((a, b) => heavy(b) - heavy(a)).slice(0, TOP_KEEP);
}

/** 账号对应的 "谁" (云 Agent 回调与定时按接入所属账号): 主人 owner, 其余子号 user:id。 */
export const whoOfUid = (uid: string, ownerId: string): string => (uid === ownerId ? WHO_OWNER : `user:${uid}`);

/** HTTP 鉴权结果对应的 "谁": 子号按账号, Agent key 带 key 名, 主人会话里不是主人角色的按账号, 其余 owner。 */
export function whoOfPrincipal(p: Principal): [string, string | undefined] {
  if (!p.owner) return p.member ? [`user:${p.member.user.id}`, undefined] : [`key:${p.key.id}`, p.key.name];
  return p.user && p.user.role !== "owner" ? [`user:${p.user.id}`, undefined] : [WHO_OWNER, undefined];
}

/** 长连接附件对应的 "谁": 外接令牌, Agent key, 子号, 其余是主人设备。 */
export function whoOfAttachment(a: { ctx?: string; keyId?: string; uid?: string; member?: boolean; name?: string }): [string, string | undefined] {
  if (a.ctx) return [`ctx:${a.ctx}`, a.name];
  if (a.keyId) return [`key:${a.keyId}`, a.name];
  if (a.member && a.uid) return [`user:${a.uid}`, undefined];
  return [WHO_OWNER, undefined];
}

/** 几个实例的按谁分账并成一份 (ctx cf 合并主 Hub, 子号 Hub, HxoaWatcher): 同一个 谁 相加, 最重入口取两边合并后的前几个。 */
export function mergeWho(into: Record<string, CfSqlWho>, from: Record<string, CfSqlWho> | undefined): Record<string, CfSqlWho> {
  for (const [k, x] of Object.entries(from ?? {})) {
    const o = into[k];
    if (!o) into[k] = { ...x, top: [...x.top] };
    else into[k] = { ...o, ...(x.name ? { name: x.name } : {}), n: o.n + x.n, r: o.r + x.r, w: o.w + x.w, ms: o.ms + x.ms, top: topWith(o.top, new Map(x.top.map((t) => [t.entry, t]))) };
  }
  return into;
}

/** 几个实例的同一小时桶: 按谁的读写与回落次数 (#2033) 并进 o。 */
export function mergeHourInto(o: CfSqlHour, h: CfSqlHour): void {
  const who = mergeHourWho(o.who, h.who);
  if (who) o.who = who;
  for (const [e, m] of Object.entries(h.fall ?? {})) for (const [k, n] of Object.entries(m)) (((o.fall ??= {})[e] ??= {})[k] = (o.fall[e]![k] ?? 0) + n);
}

/** 小时桶里的按谁相加。 */
export function mergeHourWho(into: Record<string, CfRW> | undefined, from: Record<string, CfRW> | undefined): Record<string, CfRW> | undefined {
  if (!from) return into;
  const o = into ?? {};
  for (const [k, x] of Object.entries(from)) {
    const a = (o[k] ??= { r: 0, w: 0 });
    a.r += x.r;
    a.w += x.w;
  }
  return o;
}
