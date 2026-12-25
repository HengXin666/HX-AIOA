import type { CloudQuotaAccount } from "@hx-aioa/protocol";
import { gwLate } from "../cloud-agent/gw-prefetch";

// 网关 /quota 慢过列表等待上限时 (#1569), 由 Worker 后台取完送回; Hub 只挂一个等它的 Promise, 不开计时器 (计时器会让 DO 一直醒着按时长计费)
type QuotaMap = Map<string, CloudQuotaAccount>;
type Parse = (accounts: string[]) => Promise<QuotaMap>;
type Wait = { at: number; accounts: string[]; resolve: (m: QuotaMap) => void; reject: (e: unknown) => void };
const waiting = new Map<string, Wait>();
// 送回比挂上等的还早 (fill 还在拼列表) 时先存着
const early = new Map<string, { at: number; parse: Parse }>();
const keyOf = (uid: string, gw: string) => `${uid} ${gw}`;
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

/** 等了 maxMs 还没送回 (Worker 中途没了) 就作废, 下次照常取; 返回是否作废。 */
export function laterStale(uid: string, gw: string, maxMs: number, now = Date.now()): boolean {
  const k = keyOf(uid, gw);
  const w = waiting.get(k);
  if (!w || now - w.at < maxMs) return false;
  waiting.delete(k);
  w.reject(new Error(ERR_LOST));
  return true;
}

/** Worker 送回: 有在等的就按它的账号解析后交给它, 没有就先存着。 */
export function settleLater(uid: string, gw: string, parse: Parse, now = Date.now()): void {
  const k = keyOf(uid, gw);
  const w = waiting.get(k);
  if (!w) return void early.set(k, { at: now, parse });
  waiting.delete(k);
  parse(w.accounts).then(w.resolve, w.reject);
}
