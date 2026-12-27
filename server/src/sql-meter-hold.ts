// 空档持有者 (#1789): CF 对可休眠的空闲 DO 不计时长, 挂着定时器或出站 I/O 的空闲照墙钟计; 记下每个挂起项的起止与来源, 空档按持有者拆
export const HOLD_IDLE = "idle";
const MAX_DONE = 2_000;

// site (#1985): 出站 I/O 的调用链 (由近到远几层函数名), 只给按调用处细分的 holdSite 用, label 不变
type Span = { label: string; t0: number; t1: number; site?: string };

export class HoldTally {
  private seq = 0;
  private readonly open_ = new Map<number, { label: string; t0: number; site?: string }>();
  private done: Span[] = [];

  constructor(private readonly now: () => number = Date.now) {}

  open(label: string, site?: string): number {
    const id = ++this.seq;
    this.open_.set(id, { label, t0: this.now(), ...(site ? { site } : {}) });
    return id;
  }

  close(id: number): void {
    const o = this.open_.get(id);
    if (!o) return;
    this.open_.delete(id);
    const t1 = this.now();
    if (t1 > o.t0) this.done.push({ label: o.label, t0: o.t0, t1, ...(o.site ? { site: o.site } : {}) });
    if (this.done.length > MAX_DONE) this.done.splice(0, this.done.length - MAX_DONE);
  }

  /** 把 [a, b) 拆成段: 每一刻记给当时挂着的最早开始的那项, 没有挂起的记 idle; 早于 a 结束的记录丢掉。 */
  split(a: number, b: number): Span[] {
    this.done = this.done.filter((s) => s.t1 > a);
    if (b <= a) return [];
    const all: Span[] = [...this.done, ...[...this.open_.values()].map((o) => ({ label: o.label, t0: o.t0, t1: Infinity, ...(o.site ? { site: o.site } : {}) }))].filter((s) => s.t0 < b && s.t1 > a);
    const cuts = [...new Set([a, b, ...all.flatMap((s) => [s.t0, s.t1]).filter((t) => t > a && t < b)])].sort((x, y) => x - y);
    const out: Span[] = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const [t0, t1] = [cuts[i]!, cuts[i + 1]!];
      const who = all.filter((s) => s.t0 <= t0 && s.t1 >= t1).sort((x, y) => x.t0 - y.t0)[0];
      const label = who?.label ?? HOLD_IDLE;
      const site = who?.site;
      const last = out[out.length - 1];
      if (last && last.label === label && last.site === site && last.t1 === t0) last.t1 = t1;
      else out.push({ label, t0, t1, ...(site ? { site } : {}) });
    }
    return out;
  }
}

export const holds = new HoldTally();

const hostOf = (input: unknown): string => {
  try {
    const u = input instanceof Request ? input.url : String(input instanceof URL ? input.href : input);
    return new URL(u).host || "?";
  } catch {
    return "?";
  }
};

// 调用处: 栈里不是本文件的帧的函数名 (打包后没有文件名, 函数名还在), 由近到远取 depth 层用 < 连起来
function siteOf(depth = 1): string {
  const lines = (new Error().stack ?? "").split("\n").slice(1);
  const out: string[] = [];
  for (const l of lines) {
    if (l.includes("sql-meter-hold") || /\b(wrappedSetTimeout|wrappedFetch|siteOf)\b/.test(l)) continue;
    const m = /at (?:async )?([\w$.<>]+) \(/.exec(l);
    if (m && out[out.length - 1] !== m[1]) out.push(m[1]!);
    if (out.length >= depth) break;
  }
  return out.length ? out.join("<") : "?";
}
// 出站 I/O 多经同一个客户端包装 (如云 Agent 网关的 fetch), 只取一层分不出是谁发的 (#1985)
export const FETCH_SITE_DEPTH = 4;

let installed = false;

/** 本隔离里给 setTimeout / fetch 记挂起 (只装一次, 行为不变)。 */
export function installHolds(t: HoldTally = holds): void {
  if (installed) return;
  installed = true;
  const g = globalThis as unknown as { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout; fetch: typeof fetch };
  const st = g.setTimeout.bind(globalThis);
  const ct = g.clearTimeout.bind(globalThis);
  const live = new Map<unknown, number>();
  g.setTimeout = function wrappedSetTimeout(fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) {
    const id = t.open(`timer:${siteOf()}`);
    const h = st((...a: unknown[]) => {
      live.delete(h);
      t.close(id);
      fn(...a);
    }, ms, ...rest);
    live.set(h, id);
    return h;
  } as typeof setTimeout;
  g.clearTimeout = function (h?: number | null) {
    const id = live.get(h);
    if (id !== undefined) {
      live.delete(h);
      t.close(id);
    }
    ct(h ?? null);
  } as typeof clearTimeout;
  const f = g.fetch.bind(globalThis);
  g.fetch = function wrappedFetch(input: RequestInfo | URL, init?: RequestInit) {
    const id = t.open(`fetch:${hostOf(input)}`, siteOf(FETCH_SITE_DEPTH));
    return f(input, init).finally(() => t.close(id));
  } as typeof fetch;
}
