import { agentsTouch } from "../ctx/agents-touch";
import { QUOTA_KNOWN_MS, cloudQuotaLeft, type CloudQuotaAccount } from "@hx-aioa/protocol";

// 账号最近可信额度 (#1783): 任何一次读到的账号额度都记下, 人员池整份 /quota 取不到时回填; 只在内存, 换实例丢, 下一次读数补上
export { QUOTA_KNOWN_MS };
const KNOWN_MAX = 4096;
type Known = { q: CloudQuotaAccount; at: number };
const known = new Map<string, Known>();
const keyOf = (uid: string, gw: string, accountId: string) => `${uid}\n${gw}\n${accountId}`;

/** 记下读得出剩余的读数 (出错或没有读数的不记); 超过上限丢最早记的。 */
export function rememberQuota(uid: string, gw: string, list: Iterable<CloudQuotaAccount>, now = Date.now()): void {
  for (const q of list) {
    if (!q.accountId || cloudQuotaLeft(q) === undefined) continue;
    const k = keyOf(uid, gw, q.accountId);
    known.delete(k);
    known.set(k, { q, at: now });
    if (known.size > KNOWN_MAX) known.delete(known.keys().next().value as string);
    agentsTouch();
  }
}

/** 颁发人记着的读数 (人员池镜像, #1803); 过期的由合成方按 at 判。 */
export const knownOf = (uid: string): { gateway: string; q: CloudQuotaAccount; at: number }[] =>
  [...known].flatMap(([k, v]) => {
    const [u, gateway] = k.split("\n");
    return u === uid ? [{ gateway: gateway!, q: v.q, at: v.at }] : [];
  });

/** QUOTA_KNOWN_MS 内的最近读数; 过期的顺手删掉。 */
export function knownQuota(uid: string, gw: string, accountId: string, now = Date.now()): CloudQuotaAccount | undefined {
  const k = keyOf(uid, gw, accountId);
  const hit = known.get(k);
  if (!hit) return undefined;
  if (now - hit.at < QUOTA_KNOWN_MS) return hit.q;
  known.delete(k);
  return undefined;
}

/** 单测用: 相当于 DO 被回收。 */
export const resetKnownQuota = () => known.clear();
