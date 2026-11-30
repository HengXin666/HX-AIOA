import { checkMmbWatch, MAX_MMB_HIST, MMB_PLUGIN, MMB_RUN, MMB_RUN_ID, MMB_SNAP, MMB_WATCH, type MmbJob, type MmbReport, type MmbSnap, type MmbWatch } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { pushPData } from "../plugins/notify";
import type { PDataStore } from "../plugins/pdata";

// 跌幅达到这个比例 (相对上一次最低价) 才算降价, 过滤掉几块钱的抖动
export const MMB_DROP_RATIO = 0.03;
export type MmbAlert = { uid: string; id: string; title: string; from?: number; to: number; target?: number; mall: string; url?: string };

/** 慢慢买: 清单与结果都在调用者账号自己的 pdata 里; 采集器经这里按账号读清单, 回写结果与进度。 */
export class MmbService {
  constructor(private readonly core: () => Core) {}

  private get pdata(): PDataStore {
    return this.core().pdata;
  }

  /** 所有启用了插件的账号里打开的监控项。 */
  jobs(): MmbJob[] {
    const kernel = this.core().kernel;
    return this.pdata
      .allWith(MMB_PLUGIN, MMB_WATCH, ["kw"])
      .filter(({ acct, item }) => checkMmbWatch(item.body) === null && (item.body as MmbWatch).on && kernel.isEnabled(acct, MMB_PLUGIN))
      .map(({ acct, item }) => ({ uid: acct, id: item.id, watch: item.body as MmbWatch }));
  }

  /** 导入监控项: 校验不过或已有同 id 的跳过, 返回写入条数。 */
  seed(uid: string, items: { id: string; watch: MmbWatch }[]): number {
    let n = 0;
    for (const { id, watch } of items) {
      if (typeof id !== "string" || !/^[\w.-]{1,64}$/.test(id) || checkMmbWatch(watch) !== null || this.pdata.get(uid, MMB_PLUGIN, MMB_WATCH, id)) continue;
      const res = this.pdata.put(uid, MMB_PLUGIN, MMB_WATCH, id, 0, watch);
      if ("ok" in res) {
        n += 1;
        pushPData(this.core(), uid, MMB_PLUGIN, MMB_WATCH, res.ok.rev);
      }
    }
    return n;
  }

  /** 回写一次: 先写进度再写结果, 各推一次增量; 返回需要提醒的降价。 */
  report(r: MmbReport, now = Date.now()): MmbAlert | null {
    if (!this.core().kernel.isEnabled(r.uid, MMB_PLUGIN)) return null;
    if (r.run) this.write(r.uid, MMB_RUN, MMB_RUN_ID, { ...r.run, at: now });
    if (!r.item) return null;
    const watch = this.pdata.get(r.uid, MMB_PLUGIN, MMB_WATCH, r.item.id);
    if (!watch || watch.deleted) return null;
    const old = this.pdata.get(r.uid, MMB_PLUGIN, MMB_SNAP, r.item.id);
    const prev = old && !old.deleted ? (old.body as MmbSnap) : null;
    const snap = nextSnap(prev, r.item, now);
    this.write(r.uid, MMB_SNAP, r.item.id, snap);
    return alertOf(r.uid, r.item.id, watch.body as MmbWatch, prev, snap);
  }

  private write(uid: string, coll: string, id: string, body: unknown): void {
    for (let i = 0; i < 2; i++) {
      const cur = this.pdata.get(uid, MMB_PLUGIN, coll, id);
      const res = this.pdata.put(uid, MMB_PLUGIN, coll, id, cur?.ver ?? 0, body);
      if ("ok" in res) return pushPData(this.core(), uid, MMB_PLUGIN, coll, res.ok.rev);
      if ("error" in res) throw new Error(res.error);
    }
  }
}

/** 累积走势与历史最低; 价格没变只刷新时间, 不加点。 */
export function nextSnap(prev: MmbSnap | null, item: NonNullable<MmbReport["item"]>, now: number): MmbSnap {
  const offers = [...item.offers].sort((a, b) => a.p - b.p);
  const best = offers[0];
  const hist = prev?.hist ?? [];
  const last = hist.at(-1);
  const nextHist = best && last?.[1] !== best.p ? [...hist, [now, best.p] as [number, number]].slice(-MAX_MMB_HIST) : hist;
  const lower = best && (prev?.low === undefined || best.p < prev.low);
  return {
    state: item.state,
    at: now,
    ...(best ? { best } : {}),
    offers,
    ...(prev?.best ? { prev: prev.best.p } : prev?.prev !== undefined ? { prev: prev.prev } : {}),
    ...(lower ? { low: best!.p, lowAt: now } : prev?.low !== undefined ? { low: prev.low, lowAt: prev.lowAt } : {}),
    hist: nextHist,
    ...(item.err ? { err: item.err } : {}),
  };
}

/** 跌破目标价 (第一次跌破), 或比上一次最低价跌了 3% 以上。 */
export function alertOf(uid: string, id: string, w: MmbWatch, prev: MmbSnap | null, snap: MmbSnap): MmbAlert | null {
  const best = snap.best;
  const was = prev?.best?.p;
  if (!best || was === undefined) return null;
  const hitTarget = w.target !== undefined && best.p <= w.target && was > w.target;
  const dropped = best.p <= was * (1 - MMB_DROP_RATIO);
  if (!hitTarget && !dropped) return null;
  return { uid, id, title: w.title, from: was, to: best.p, ...(w.target !== undefined ? { target: w.target } : {}), mall: best.mall, ...(best.url ? { url: best.url } : {}) };
}
