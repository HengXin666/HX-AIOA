import { evCursor, type Envelope } from "@hx-aioa/protocol";
import type { PluginContext } from "../plugins/sdk/types";
import { groupOf } from "../store";
import type { EvPoints, EvStore } from "../store-ev";
import { EV_WRITES } from "../store-ev-core";
import { dropRows, oweRows } from "../store-fill";
import { EvClient, EvDown } from "./client";
import { fromWindow, inRange, LISTS, mergeList, ONES, type ListSpec } from "./specs";
import { HotWindow } from "./window";
import type { EvCall, EvResult } from "./wire";

type P = keyof EvPoints;
type In<X extends P> = EvPoints[X]["in"];
type Out<X extends P> = EvPoints[X]["out"];
type Any = Record<string, unknown>;
// 高水位 (#1649): 见过的最大号每过 SEG 落一次库; 冷启动 VPS 不通时 CF 从高水位 + 2 SEG 之后取号, 不会撞上 VPS 已发而没落高水位的号
const SEG = 1000;
const RETRY_MS = 15_000;
const FILL_PAGE = 200;
const FILL_PAGES = 20; // 一次最多灌 20 页 (4000 行): 一次 DO 调用的子请求有上限, 灌不完留给下一次, 其间的写照常落 CF
const K_HW = "hw";
const K_OWE = "owe";
const NONE = {};

/** ev 存主人 VPS (#1649): store.ev.* 切面的状态与路由。写先发 VPS, 不通落 CF 记待回灌; 读先问热窗口, 再问 VPS 并上 CF 里的历史, VPS 不通时 CF 加窗口。 */
export class EvVps {
  readonly win = new HotWindow();
  private readonly client: EvClient;
  private readonly meta: string;
  private hi = 0; // 两个后端发过的最大号 (seq 与 rev)
  private hw: number;
  private owe: number | null; // 降级期 CF 发的第一个号; 不为空就是还有没回灌的行
  private downUntil = 0;
  private raised = false;
  private cfTop: number | null = null;
  private recovering: Promise<boolean> | null = null;
  private priming = false;

  constructor(
    private readonly ctx: PluginContext,
    url: string,
    token: string,
  ) {
    this.meta = ctx.table("meta");
    ctx.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.meta} (k TEXT PRIMARY KEY, v INTEGER NOT NULL)`);
    const kv = new Map(ctx.sql.exec<{ k: string; v: number }>(`SELECT k, v FROM ${this.meta}`).toArray().map((r) => [r.k, r.v]));
    this.hw = kv.get(K_HW) ?? 0;
    this.owe = kv.get(K_OWE) ?? null;
    this.hi = this.hw;
    this.client = new EvClient(url.replace(/\/+$/, ""), token, this.store.hub, ctx.fetch);
    this.client.seen = (calls, results) => calls.forEach((c, i) => this.seen(c, results[i]!));
  }

  private get store(): EvStore {
    return this.ctx.core().store;
  }

  private put(k: string, v: number | null): void {
    if (v === null) this.ctx.sql.exec(`DELETE FROM ${this.meta} WHERE k = ?`, k);
    else this.ctx.sql.exec(`INSERT INTO ${this.meta} (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, k, v);
  }

  private bump(n: number | null | undefined): void {
    if (!n || n <= this.hi) return;
    this.hi = n;
    if (n - this.hw >= SEG) this.put(K_HW, (this.hw = n));
  }

  /** VPS 能用吗: 刚失败过的一段时间不试; 有没回灌的先回灌完 (之后的写才接得上号)。 */
  private async up(): Promise<boolean> {
    if (this.cfTop === null) this.bump(await this.cfHead()); // VPS 发的号接在 CF 历史之后
    if (Date.now() < this.downUntil) return false;
    if (this.owe !== null && !(await (this.recovering ??= this.refill().finally(() => (this.recovering = null))))) return false;
    if (!this.win.ready && !this.priming) {
      // 窗口从 VPS 的头号接上: 与这次调用同一个请求, 排在它前面
      this.priming = true;
      void this.client.call("store.ev.head", NONE).catch(() => undefined).finally(() => (this.priming = false));
    }
    return true;
  }

  private down(e: unknown): void {
    if (!(e instanceof EvDown)) throw e; // ev-store 答了错 (入参不对等): 照原样抛, 不落 CF 重写一遍
    this.downUntil = Date.now() + RETRY_MS;
    console.warn("ev-store 不通, 落回 CF:", e instanceof Error ? e.message : e);
  }

  /** 把降级期 CF 里的行按原 seq 回灌到 VPS, 一页一页灌完一页删一页; 灌完清掉待回灌标记。 */
  private async refill(): Promise<boolean> {
    try {
      for (let page = 0; ; page++) {
        const rows = oweRows(this.ctx.sql, this.owe!, FILL_PAGE);
        if (!rows.length) break;
        if (page === FILL_PAGES) return false;
        const r = await this.client.fill(rows);
        this.bump(r.seq);
        dropRows(this.ctx.sql, rows.map((x) => x.seq));
      }
      this.put(K_OWE, (this.owe = null));
      this.raised = false;
      this.cfTop = null;
      return true;
    } catch (e) {
      this.downUntil = Date.now() + RETRY_MS; // 灌到一半: 已灌的页已从 CF 删掉, 下次从剩下的接着灌
      console.warn("ev-store 回灌没完成, 稍后再试:", e instanceof Error ? e.message : e);
      return false;
    }
  }

  /** CF 里最大的号 (历史与没回灌的行); 一个实例读一次, 降级写跟着推。 */
  private async cfHead(): Promise<number> {
    return (this.cfTop ??= (await this.store.local("store.ev.head", NONE)).seq);
  }

  /** VPS 回的每一条按执行先后同步记账: 议题汇总照做, 号推高水位, 写的结果进热窗口。 */
  private seen(c: EvCall, r: EvResult): void {
    if ("err" in r) return;
    if (r.stat?.length) this.store.replay(r.stat);
    if (c.point === "store.ev.head" && !this.win.ready) this.win.start(Math.max((r.out as { seq: number }).seq, this.hi)); // 起点在 CF 历史之后: 启用前的行不在窗口里
    if (EV_WRITES.has(c.point as P)) this.wrote(c.point as P, c.in as Any, r.out as Any);
    if (c.point === "store.ev.head") this.bump((r.out as { seq: number }).seq);
  }

  /** 写的结果改热窗口; 改不准的 (清群, 清墓碑, 落定没命中) 窗口从当前头号重来。 */
  private wrote(point: P, input: Any, out: Any): void {
    const ev = (out.ev ?? null) as Envelope | null;
    if (ev) this.bump(evCursor(ev));
    if (point === "store.ev.put" && ev) this.win.drop(ev.id), this.win.put(ev);
    else if (point === "store.ev.pendOpen" && ev) this.win.put(ev);
    else if ((point === "store.ev.hold" || point === "store.ev.rewriteGoing") && ev) this.win.put(ev, true);
    else if (point === "store.ev.settleInPlace") ev ? this.win.put(ev, true) : this.restart();
    else if (point === "store.ev.rewrite" && out.ok) this.win.put(input.ev as Envelope, true);
    else if (point === "store.ev.clearGroup" || point === "store.ev.pruneTombstones") this.restart();
  }

  private restart(): void {
    if (this.win.ready) this.win.start(this.hi);
  }

  /** 切点入口: 写与读分开走。 */
  run<X extends P>(point: X, input: In<X>, next: () => Promise<Out<X>>): Promise<Out<X>> {
    if (point === "store.ev.withCards") return this.withCards(input as In<"store.ev.withCards">) as Promise<Out<X>>;
    if (point === "store.ev.warmTail") return next();
    return EV_WRITES.has(point) ? this.write(point, input, next) : this.read(point, input, next);
  }

  private async write<X extends P>(point: X, input: In<X>, next: () => Promise<Out<X>>): Promise<Out<X>> {
    if (await this.up()) {
      try {
        return (await this.client.call(point, input, this.hi)).out as Out<X>;
      } catch (e) {
        this.down(e);
      }
    }
    await this.degrade();
    const out = await next();
    this.wrote(point, input as Any, out as Any);
    const ev = (out as Any).ev as Envelope | null | undefined;
    if (ev) this.cfTop = Math.max(this.cfTop ?? 0, evCursor(ev));
    return out;
  }

  /** 降级写之前: CF 的取号下界抬过两个后端发过的号, 记下待回灌的起点 (一次降级落一行)。 */
  private async degrade(): Promise<void> {
    if (this.raised) return;
    const min = Math.max(this.hi, this.hw + 2 * SEG, await this.cfHead());
    this.store.raise(min);
    this.raised = true;
    if (this.owe === null) this.put(K_OWE, (this.owe = min + 1));
  }

  private async read<X extends P>(point: X, input: In<X>, next: () => Promise<Out<X>>): Promise<Out<X>> {
    const hit = this.window(point, input);
    if (hit) {
      if (this.owe !== null && Date.now() >= this.downUntil) void this.up(); // 恢复后只有读也回灌, 不让这次读等它
      return this.over(hit) as Out<X>;
    }
    if (await this.up()) {
      try {
        const out = (await this.client.call(point, input)).out as Out<X>;
        return this.over(await this.history(point, input, out)) as Out<X>;
      } catch (e) {
        this.down(e);
      }
    }
    return this.over(this.merged(point, input, await next())) as Out<X>;
  }

  /** 热窗口答得了的读 (VPS 通不通都先问它)。 */
  private window<X extends P>(point: X, input: In<X>): Out<X> | null {
    const w = this.win;
    if (!w.ready) return null;
    if (point === "store.ev.head") return { seq: this.hi } as Out<X>;
    if (point === "store.ev.bySeq") {
      const e = w.bySeq((input as In<"store.ev.bySeq">).seq);
      return e === undefined ? null : ({ ev: e } as Out<X>);
    }
    const one = ONES[point] as ((x: In<X>) => (e: Envelope) => boolean) | undefined;
    if (one) {
      const e = w.find(one(input));
      return e ? ({ ev: e } as Out<X>) : null;
    }
    const list = this.spec(point, input);
    const evs = list && fromWindow(list, w, point === "store.ev.bySeqs" ? (input as In<"store.ev.bySeqs">).seqs : undefined);
    return evs ? ({ evs } as Out<X>) : null;
  }

  private spec<X extends P>(point: X, input: In<X>): ListSpec | null {
    return (LISTS[point] as ((x: In<X>) => ListSpec) | undefined)?.(input) ?? null;
  }

  /** VPS 的结果并上 CF 里的历史 (插件启用前的行, seq 都比 VPS 的小): 只在 VPS 那路答不满或游标早于 CF 头号时读 CF。 */
  private async history<X extends P>(point: X, input: In<X>, out: Out<X>): Promise<Out<X>> {
    const top = await this.cfHead();
    if (!top) return out;
    const o = out as Any;
    const local = () => this.store.local(point, input) as Promise<Any>;
    const list = this.spec(point, input);
    if (list) {
      const evs = o.evs as Envelope[];
      const need = list.k === "after" ? list.at < top : list.k === "all" ? list.at <= top : evs.length < list.limit;
      return need ? ({ evs: mergeList(list, evs, (await local()).evs as Envelope[]) } as Out<X>) : out;
    }
    if ("ev" in o || point === "store.ev.lastBy" || point === "store.ev.lastBefore") {
      const v = "ev" in o ? o.ev : o.seq;
      return v === null ? ((await local()) as Out<X>) : out;
    }
    if (point === "store.ev.unreadBetween") {
      const x = input as In<"store.ev.unreadBetween">;
      return (x.after < top ? { n: Math.min(x.cap, (o.n as number) + ((await local()).n as number)) } : out) as Out<X>;
    }
    if (point === "store.ev.head") return { seq: Math.max(o.seq as number, top) } as Out<X>;
    if (point === "store.ev.floor") return { seq: Math.max(o.seq as number, ((await local()).seq as number) ?? 0) } as Out<X>;
    return out;
  }

  /** VPS 不通: CF 的结果 (历史与降级期的行) 并上热窗口里的近期行。 */
  private merged<X extends P>(point: X, input: In<X>, cf: Out<X>): Out<X> {
    const o = cf as Any;
    const rows = this.win.all();
    const list = this.spec(point, input);
    if (list) return { evs: mergeList(list, rows.filter(inRange(list)), o.evs as Envelope[]) } as Out<X>;
    const one = ONES[point] as ((x: In<X>) => (e: Envelope) => boolean) | undefined;
    const w = one ? this.win.find(one(input)) : point === "store.ev.bySeq" ? this.win.bySeq((input as In<"store.ev.bySeq">).seq) : undefined;
    if (w !== undefined) return { ev: w } as Out<X>;
    if (point === "store.ev.head") return { seq: Math.max(o.seq as number, this.hi) } as Out<X>;
    if (point === "store.ev.lastBy" || point === "store.ev.lastBefore") {
      const x = input as Any;
      const m = point === "store.ev.lastBy" ? (e: Envelope) => e.source.id === x.sourceId : (e: Envelope) => e.ts < (x.ts as number);
      const g = rows.filter((e) => groupOf(e) === x.grp && m(e)).reduce((n, e) => Math.max(n, e.seq), 0);
      return { seq: Math.max(g, (o.seq as number | null) ?? 0) || null } as Out<X>;
    }
    return cf;
  }

  /** 重连补发的议题卡 (#1622): 改过的卡 id 记在 Hub 的叠加里, 取卡经本插件的 get。 */
  private async withCards(x: In<"store.ev.withCards">): Promise<Out<"store.ev.withCards">> {
    const have = new Set(x.evs.map((e) => e.id));
    const ids = this.store.cards.touched(x.since, x.grps && new Set(x.grps)).filter((id) => !have.has(id));
    const more = await Promise.all(ids.map((id) => this.read("store.ev.get", { id }, () => this.store.local("store.ev.get", { id }))));
    const add = more.flatMap((m) => m.ev ?? []);
    return { evs: add.length ? [...x.evs, ...add] : x.evs };
  }

  // 议题卡读时叠加 (#1622) 在 Hub 照做: 内容在 Hub 的议题表
  private over(out: unknown): unknown {
    const o = out as Any;
    const apply = (e: Envelope) => this.store.cards.apply(e);
    if (Array.isArray(o.evs)) return { ...o, evs: (o.evs as Envelope[]).map(apply) };
    if (o.ev) return { ...o, ev: apply(o.ev as Envelope) };
    return out;
  }
}
