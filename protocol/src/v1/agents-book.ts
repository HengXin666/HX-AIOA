// 额度读数簿的判定 (#1808, #1803 移到协议): 主 DO 的人员池与读副本合成用同一份, 回填, 该补读谁, 选人单查谁逐字一致
import { dispatchPickCore } from "./agent-pick";
import { withAgentQuota } from "./agents-rows";
import type { CtxGatewayAgent } from "./ctx";
import type { CloudQuotaAccount } from "./plugin-cloud-agent";
import { cloudQuotaLeft } from "./plugin-cloud-agent-account";

const MIN = 60_000;
const HOUR = 60 * MIN;
// 读数留多久可回填; 超过 REFRESH 就该顺带补读 (还在 KNOWN 内照样回填)
export const QUOTA_KNOWN_MS = 6 * HOUR;
export const QUOTA_REFRESH_MS = 3 * HOUR;
// 读失败的账号这么久内不再补读, 列表直接写原因
export const QUOTA_FAIL_MS = 2 * HOUR;
// 整份 /quota 失败或超时一次, 这么久内不再取整份
export const QUOTA_WHOLE_OFF_MS = 30 * MIN;
// 整份 /quota 的结果缓存多久内直接用, 不再打网关 (主 DO cachedQuota; 读副本按镜像里的同一份同一时限合成, #1950)
export const QUOTA_TTL_MS = 30_000;
// 排进补读后这么久内不再排, 让补读按队轮转
export const QUOTA_RETRY_MS = 10 * MIN;
// 每次带额度的调用每个网关最多补读这么多个; 选人回填后仍无人可派时单查前几个, 最多等这么久
export const FILL_MAX = 24;
export const PICK_FILL_MAX = 3;
export const PICK_FILL_MS = 6_000;
// 没读数的行的说明; 整份熔断里的网关级说明
export const QUOTA_FILLING = "额度还没读到 (逐个补读中), 稍后再查";
export const QUOTA_WHOLE_OFF = "整份 /quota 太慢已暂停 30 分钟, 额度改逐个补读";

/** 一个网关的读数簿 (颁发人 + 网关一本): 读数, 补读失败 (until 是退避到哪一刻), 排过补读的时刻。 */
export type QuotaBook = {
  rows: ReadonlyMap<string, { q: CloudQuotaAccount; at: number }>;
  fails: ReadonlyMap<string, { error: string; at: number; until: number }>;
  tried: ReadonlyMap<string, number>;
};
export type FillRow = CtxGatewayAgent & { accountId: string };

/** KNOWN 内的读数; 没有给 undefined。 */
export function bookKnown(b: QuotaBook, accountId: string, now: number): CloudQuotaAccount | undefined {
  const hit = b.rows.get(accountId);
  return hit && now - hit.at < QUOTA_KNOWN_MS ? hit.q : undefined;
}

/** 近期补读失败的原因; 没失败或已过退避给 undefined。 */
export function bookFail(b: QuotaBook, accountId: string, now: number): string | undefined {
  const f = b.fails.get(accountId);
  return f && now < f.until ? f.error : undefined;
}

/** 失败的退避到哪一刻: soft (超时, 连不上, 上游慢) QUOTA_RETRY_MS, 其余 QUOTA_FAIL_MS (#1808 第三刀)。 */
export const failUntil = (at: number, soft: boolean): number => at + (soft ? QUOTA_RETRY_MS : QUOTA_FAIL_MS);

/** 补读概况里读数簿的那几样 (ctx pool --json 的 quotaFill): 读数数, 退避中的 (其中短退避的), 刚排过的, 最旧读数几分钟前。 */
export function bookFillView(b: QuotaBook, now: number): { known: number; failing: number; softFailing: number; tried: number; oldestMin?: number } {
  const rows = [...b.rows.values()].filter((r) => now - r.at < QUOTA_KNOWN_MS);
  const fails = [...b.fails.values()].filter((f) => now < f.until);
  const oldest = rows.reduce((m, r) => Math.min(m, r.at), now);
  return { known: rows.length, failing: fails.length, softFailing: fails.filter((f) => f.until - f.at <= QUOTA_RETRY_MS).length, tried: [...b.tried.values()].filter((at) => now - at < QUOTA_RETRY_MS).length, ...(rows.length ? { oldestMin: Math.round((now - oldest) / 60_000) } : {}) };
}

/** 该补读的时刻: 没读数或读数超过 REFRESH, 不在失败退避里, 也不是刚排过的; 不该补给 undefined, 越小越该先补。 */
export function bookDueAt(b: QuotaBook, accountId: string, now: number): number | undefined {
  if (bookFail(b, accountId, now) !== undefined) return undefined;
  const tried = b.tried.get(accountId);
  if (tried !== undefined && now - tried < QUOTA_RETRY_MS) return undefined;
  const at = b.rows.get(accountId)?.at;
  if (at === undefined) return 0;
  return now - at >= QUOTA_REFRESH_MS ? at : undefined;
}

/** 补读的候选: 有账号, 不忙, 没用完, 没拒接, 不是本地锁定。 */
export const fillCandidate = (a: CtxGatewayAgent): a is FillRow => !!a.accountId && !a.busy && !a.quotaOut && !a.refused && !a.localOnly;

/** 每个网关该补读的空闲候选: 已接入在前, 没读数的在前, 再按读数从旧到新。 */
export function dueRows(rows: readonly CtxGatewayAgent[], bookOf: (gw: string) => QuotaBook, now: number): Map<string, FillRow[]> {
  const byGw = new Map<string, { a: FillRow; due: number }[]>();
  for (const a of rows) {
    const due = fillCandidate(a) ? bookDueAt(bookOf(a.gateway), a.accountId, now) : undefined;
    if (due === undefined) continue;
    const list = byGw.get(a.gateway) ?? (byGw.set(a.gateway, []), byGw.get(a.gateway)!);
    list.push({ a: a as FillRow, due });
  }
  return new Map([...byGw].map(([gw, l]) => [gw, l.sort((x, y) => Number(!!y.a.attached) - Number(!!x.a.attached) || x.due - y.due).map((x) => x.a)]));
}

/** 选人回填后一个可派的都没有时要单查的: 额度未知且不在失败退避里的空闲候选, 已接入在前, 没排过或排得最早的先, 前 PICK_FILL_MAX 个。 */
export function pickFillRows(rows: readonly CtxGatewayAgent[], bookOf: (gw: string) => QuotaBook, now: number): FillRow[] {
  if (dispatchPickCore([...rows]).pick.length) return [];
  const tried = (a: FillRow) => bookOf(a.gateway).tried.get(a.accountId) ?? 0;
  return rows
    .filter((a): a is FillRow => fillCandidate(a) && a.quotaLeft === undefined && bookFail(bookOf(a.gateway), a.accountId, now) === undefined)
    .sort((x, y) => Number(!!y.attached) - Number(!!x.attached) || tried(x) - tried(y))
    .slice(0, PICK_FILL_MAX);
}

/** 行的额度: 这次整份读数, 否则读数簿; 都没有时 note 为真写原因 (补读失败的原因或还在补读)。返回用到的读数 (判额度用完用)。 */
export function backfillRows(rows: CtxGatewayAgent[], whole: ReadonlyMap<string, CloudQuotaAccount>, bookOf: (gw: string) => QuotaBook, now: number, note: boolean): Map<string, CloudQuotaAccount> {
  const used = new Map<string, CloudQuotaAccount>();
  for (const a of rows) {
    if (!a.accountId || a.quotaLeft !== undefined) continue;
    const b = bookOf(a.gateway);
    const w = whole.get(a.accountId);
    const q = (w && cloudQuotaLeft(w) !== undefined ? w : undefined) ?? bookKnown(b, a.accountId, now) ?? w;
    if (q && cloudQuotaLeft(q) !== undefined) delete a.quotaError;
    if (q) used.set(a.accountId, q);
    withAgentQuota(a, q ?? (note ? { accountId: a.accountId, meters: [], error: bookFail(b, a.accountId, now) ?? QUOTA_FILLING } : undefined));
  }
  return used;
}
