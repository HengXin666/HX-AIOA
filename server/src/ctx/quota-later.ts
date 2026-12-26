import type { CloudQuotaAccount } from "@hx-aioa/protocol";
import { gwLate } from "../cloud-agent/gw-prefetch";

// 网关 /quota 慢过列表等待上限时 (#1569), 由 Worker 后台取完送回; Hub 只挂一个等它的 Promise, 不开计时器 (计时器会让 DO 一直醒着按时长计费)
type QuotaMap = Map<string, CloudQuotaAccount>;
type Parse = (accounts: string[]) => Promise<QuotaMap>;
type Wait = { at: number; accounts: string[]; resolve: (m: QuotaMap) => void; reject: (e: unknown) => void };
const waiting = new Map<string, Wait>();
// 送回比挂上等的还早 (fill 还在拼列表) 时先存着
const early = new Map<string, { at: number; parse: Parse }>();
// Worker 送不回或送回出错的接入, 这段时间里额度照原路在 Hub 取, 不让额度一直取不到
const lost = new Map<string, number>();
const LOST_MS = 10 * 60_000;
const keyOf = (uid: string, gw: string) => `${uid} ${gw}`;

/** 这个接入近期 Worker 没送成额度: 清单里不再带 /quota。 */
export const workerLost = (uid: string, gw: string, now = Date.now()): boolean => now - (lost.get(keyOf(uid, gw)) ?? -Infinity) < LOST_MS;
const ERR_LOST = "额度后台没送回";

/** 这次请求里该接入的额度被 Worker 标了 late: 给一个等它送回的 Promise; 没标就给 undefined, 照常自己取。 */
export function laterQuota(uid: string, gw: string, accounts: string[], maxMs: number, now = Date.now()): Promise<QuotaMap> | undefined {
  if (!gwLate(gw)) return undefined;
  const k = keyOf(uid, gw);
  const e = early.get(k);
  early.delete(k);
  if (e && now - e.at < maxMs) return e.parse(accounts);
  return new Promise((resolve, reject) => void waiting.set(k, { at: now, accounts, resolve, reject }));
}

/** 等了 maxMs 还没送回就作废, 下次清单照常带上让 Worker 再取; 返回是否作废。 */
export function laterStale(uid: string, gw: string, maxMs: number, now = Date.now()): boolean {
  const k = keyOf(uid, gw);
  const w = waiting.get(k);
  if (!w || now - w.at < maxMs) return false;
  waiting.delete(k);
  // 慢额度并进下一次调用交回 (#23241): 没等到多半是下一次落在别的 Worker 实例, 不算 Worker 丢了, 下次清单照常带 /quota 让 Worker 再取, 不在 DO 里自取
  w.reject(new Error(ERR_LOST));
  return true;
}

/** Worker 送回: 有在等的就按它的账号解析后交给它, 没有就先存着; ok 为假 (Worker 那边超时或连不上) 时 parse 在 Hub 现取, 并记下近期别再交给 Worker。 */
export function settleLater(uid: string, gw: string, parse: Parse, ok: boolean, now = Date.now()): void {
  const k = keyOf(uid, gw);
  if (ok) lost.delete(k);
  else lost.set(k, now);
  const w = waiting.get(k);
  if (!w) return void early.set(k, { at: now, parse });
  waiting.delete(k);
  parse(w.accounts).then(w.resolve, w.reject);
}
