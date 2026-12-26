import { cloudQuotaLeft, dispatchPickCore, type CloudQuotaAccount, type CtxGatewayAgent, type CtxQuotaMeter } from "@hx-aioa/protocol";
import { withGwHits, type GwHit } from "../cloud-agent/gw-prefetch";
import { failKind, knownQuota, noteFillBatch, quotaDueAt, quotaFailText, quotaReadFailed, quotaTried, quotaTriedAt, rememberQuota, type FillOutcome } from "../cloud-agent/quota-known";

export { knownQuota, quotaFailText, rememberQuota } from "../cloud-agent/quota-known";

// 选人顺带逐个补读 (#1808): 每次带额度的人员池调用, 从空闲候选里挑没读数或读数旧了的, 排进下一次 Worker 的代取清单 (单账号额度),
// 下一次交回时当场读进读数簿; Hub 不为它等网关 (#1569)。没经 Worker 的调用才在 Hub 后台补一批。不新增轮询
export const FILL_MAX = 24;
export const FILL_CONCURRENCY = 4;
// pick 回填后一个可派的都没有时 (#1783): 在 Hub 单查前几个, 最多等这么久
export const PICK_FILL_MAX = 3;
export const PICK_FILL_MS = 6_000;

type Row = CtxGatewayAgent & { accountId: string };
type Acc = Pick<Row, "gateway" | "accountId">;
type Read = (a: Acc) => Promise<CloudQuotaAccount | undefined>;

// 颁发人 + 网关 → 下一次要代取的账号; 没经 Worker 时在 Hub 跑的那一批
const nextFill = new Map<string, string[]>();
const batches = new Map<string, Promise<void>>();
const NO_READING = "网关没给额度读数";
// 没读数的行的说明 (#1808)
export const QUOTA_FILLING = "额度还没读到 (逐个补读中), 稍后再查";
const FULL = 100;
const keyOf = (uid: string, gw: string) => `${uid}\n${gw}`;
const candidate = (a: CtxGatewayAgent): a is Row => !!a.accountId && !a.busy && !a.quotaOut && !a.refused && !a.localOnly;

/** 下一次 Worker 要代取单账号额度的账号 (agents-route.ts planParts 读)。 */
export const fillPlan = (uid: string, gw: string): string[] => nextFill.get(keyOf(uid, gw)) ?? [];

export type FillDone = { outcome: FillOutcome; reason?: string };
/** 读一个: 读到记进读数簿; 一切失败都记原因 (#1808 第三刀: 超时, 连不上, 上游慢也记, 短退避), 人员池行里看得到为什么没读数。 */
export async function readOne(uid: string, a: Acc, read: Read): Promise<FillDone> {
  try {
    const q = await read(a);
    if (q && !q.error && cloudQuotaLeft(q) !== undefined) return (rememberQuota(uid, a.gateway, [q]), { outcome: "ok" });
    const reason = q?.error || NO_READING;
    quotaReadFailed(uid, a.gateway, a.accountId, reason);
    return { outcome: "hard", reason };
  } catch (e) {
    const k = failKind(e);
    quotaReadFailed(uid, a.gateway, a.accountId, k.reason, k.soft);
    return { outcome: k.soft ? "soft" : "hard", reason: k.reason };
  }
}

/** Worker 交回的补读结果逐条在只含它的作用域里重放读进读数簿 (同自己取的解析与报错, 不受人员池里写请求清空作用域影响), 每个网关记一批结果; 晚到的只计数, 由 Worker 后台送回。 */
export async function settleFills(uid: string, hits: Array<GwHit & { accountId: string }>, gwOf: (h: GwHit & { accountId: string }) => string | undefined, read: Read): Promise<void> {
  const done = new Map<string, Array<FillDone & { ms?: number }>>();
  await eachLimit(hits, FILL_MAX, async (h) => {
    const gw = gwOf(h);
    if (!gw) return;
    const d = h.late ? { outcome: "late" as const } : await withGwHits([h], () => readOne(uid, { gateway: gw, accountId: h.accountId }, read));
    (done.get(gw) ?? (done.set(gw, []), done.get(gw)!)).push({ ...d, ...(h.ms !== undefined ? { ms: h.ms } : {}) });
  });
  for (const [gw, list] of done) noteFillBatch(uid, gw, list);
}

/** 每个网关该补读的空闲候选: 已接入在前, 没读数的在前, 再按读数从旧到新。 */
function dueOf(uid: string, rows: CtxGatewayAgent[]): Map<string, Row[]> {
  const byGw = new Map<string, { a: Row; due: number }[]>();
  for (const a of rows) {
    const due = candidate(a) ? quotaDueAt(uid, a.gateway, a.accountId) : undefined;
    if (due === undefined) continue;
    const list = byGw.get(a.gateway) ?? (byGw.set(a.gateway, []), byGw.get(a.gateway)!);
    list.push({ a: a as Row, due });
  }
  return new Map([...byGw].map(([gw, l]) => [gw, l.sort((x, y) => Number(!!y.a.attached) - Number(!!x.a.attached) || x.due - y.due).map((x) => x.a)]));
}

/**
 * 带额度的人员池调用: got 是这次 Worker 代取到的账号 (null = 没经 Worker)。代取到的当场读进读数簿 (重放, 不出网);
 * 剩下该补的取前 FILL_MAX 个排进下一次的代取清单。没经 Worker 时在 Hub 后台补一批 (同一网关一批跑完才开下一批), 不等它。
 */
export async function fillQuota(uid: string, rows: CtxGatewayAgent[], read: Read, hits: Array<GwHit & { accountId: string }> | null): Promise<void> {
  // Worker 这次交回的: 是上次排下的, 不论还该不该补都当场重放读进读数簿 (按进作用域时的快照, #1808 第三刀)
  const got = hits ? new Set(hits.map((h) => h.accountId)) : null;
  const gwOf = (h: GwHit & { accountId: string }) => h.gw ?? rows.find((a) => a.accountId === h.accountId)?.gateway;
  const now = hits ? settleFills(uid, hits, gwOf, read) : Promise.resolve();
  if (got) for (const gw of new Set(rows.map((a) => a.gateway))) nextFill.delete(keyOf(uid, gw));
  for (const [gw, list] of dueOf(uid, rows)) {
    const k = keyOf(uid, gw);
    if (got) {
      const next = list.filter((a) => !got.has(a.accountId)).slice(0, FILL_MAX);
      // 排过的 QUOTA_RETRY_MS 内不再排: 超时或晚到的不堵在队首, 下一次排后面的
      for (const a of next) quotaTried(uid, gw, a.accountId);
      nextFill.set(k, next.map((a) => a.accountId));
    } else if (!batches.has(k)) {
      const batch = list.slice(0, FILL_MAX);
      for (const a of batch) quotaTried(uid, gw, a.accountId);
      batches.set(k, eachLimit(batch, FILL_CONCURRENCY, async (a) => void (await readOne(uid, a, read))).finally(() => batches.delete(k)));
    }
  }
  await now;
}

/** pick 回填后一个可派的都没有 (#1783): 在 Hub 单查前 PICK_FILL_MAX 个额度未知且没在失败退避里的空闲候选 (没排过或排得最早的先) (已接入在前), 最多等 waitMs。 */
export async function pickFill(uid: string, rows: CtxGatewayAgent[], read: Read, waitMs = PICK_FILL_MS): Promise<void> {
  if (dispatchPickCore(rows).pick.length) return;
  // 没排过的在前, 再按上次排的从早到晚 (#1808): 上回单查超时的不再次次占住这几个名额; 同一账号在飞的读会合并, 不重复打网关
  const tried = (a: Row) => quotaTriedAt(uid, a.gateway, a.accountId);
  const list = rows.filter((a): a is Row => candidate(a) && a.quotaLeft === undefined && quotaFailText(uid, a.gateway, a.accountId) === undefined).sort((x, y) => Number(!!y.attached) - Number(!!x.attached) || tried(x) - tried(y)).slice(0, PICK_FILL_MAX);
  if (!list.length) return;
  for (const a of list) quotaTried(uid, a.gateway, a.accountId);
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(list.map((a) => readOne(uid, a, read))), new Promise<void>((r) => (timer = setTimeout(r, waitMs)))]);
  if (timer) clearTimeout(timer);
}

/** 同时最多 limit 个在跑, 依次跑完 items。 */
export async function eachLimit<T>(items: T[], limit: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++] as T);
  }));
}

/** 单测用: Hub 后台在跑的批都跑完。 */
export const fillIdle = () => Promise.all([...batches.values()]).then(() => undefined);
/** 单测用: 清掉代取清单与批记录。 */
export const resetFill = () => (nextFill.clear(), batches.clear());

function meters(q: CloudQuotaAccount): CtxQuotaMeter[] {
  return q.meters.map((m) => ({ label: m.label, used: m.unit === "percent" ? (m.percent ?? m.used) : m.used, limit: m.unit === "percent" ? FULL : m.limit, unit: m.unit }));
}

/** 把一份读数写到列表行上 (剩余, 满额, 各项用量); 出错写原因。 */
export function withQuota(a: CtxGatewayAgent, q: CloudQuotaAccount | undefined): void {
  if (!q) return;
  if (q.error) a.quotaError = q.error;
  const left = cloudQuotaLeft(q);
  if (left === undefined) return;
  a.quotaLeft = left;
  a.quotaFull = left >= FULL;
  a.quotaMeters = meters(q);
}

/** 行的额度: 这次整份读数, 否则读数簿; 都没有时 note 为真写原因 (补读失败的原因或还在补读)。返回用到的读数 (判额度用完用)。 */
export function backfill(uid: string, rows: CtxGatewayAgent[], whole: Map<string, CloudQuotaAccount>, note: boolean): Map<string, CloudQuotaAccount> {
  const used = new Map<string, CloudQuotaAccount>();
  for (const a of rows) {
    if (!a.accountId || a.quotaLeft !== undefined) continue;
    const w = whole.get(a.accountId);
    const q = (w && cloudQuotaLeft(w) !== undefined ? w : undefined) ?? knownQuota(uid, a.gateway, a.accountId) ?? w;
    if (q && cloudQuotaLeft(q) !== undefined) delete a.quotaError;
    if (q) used.set(a.accountId, q);
    withQuota(a, q ?? (note ? { accountId: a.accountId, meters: [], error: quotaFailText(uid, a.gateway, a.accountId) ?? QUOTA_FILLING } : undefined));
  }
  return used;
}
