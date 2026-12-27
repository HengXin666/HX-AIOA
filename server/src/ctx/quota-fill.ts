import { FILL_MAX, backfillRows, cloudQuotaLeft, dueRows, normalizeQuotaAccount, normalizeQuotaReport, pickFillRows, type AgentsRead, type AgentsWhole, type CloudQuotaAccount, type CtxGatewayAgent } from "@hx-aioa/protocol";
import { withGwHits, type GwHit } from "../cloud-agent/gw-prefetch";
import { failKind, noteFillBatch, noteWholeQuota, quotaBookOf, quotaReadFailed, quotaTried, rememberQuota, type FillOutcome } from "../cloud-agent/quota-known";
import type { Core } from "../core";
import { quotaSeen } from "./quota-watch";
import { agentsTouch } from "./agents-touch";

export { knownQuota, quotaFailText, rememberQuota } from "../cloud-agent/quota-known";
export { FILL_MAX, PICK_FILL_MAX, PICK_FILL_MS, QUOTA_FILLING } from "@hx-aioa/protocol";
import { PICK_FILL_MS } from "@hx-aioa/protocol";

// 选人顺带逐个补读 (#1808): 每次带额度的人员池调用, 从空闲候选里挑没读数或读数旧了的, 排进下一次 Worker 的代取清单 (单账号额度),
// 下一次交回时当场读进读数簿; Hub 不为它等网关 (#1569)。没经 Worker 的调用才在 Hub 后台补一批。不新增轮询
export const FILL_CONCURRENCY = 4;

type Row = CtxGatewayAgent & { accountId: string };
type Acc = Pick<Row, "gateway" | "accountId">;
type Read = (a: Acc) => Promise<CloudQuotaAccount | undefined>;

// 颁发人 + 网关 → 下一次要代取的账号; 没经 Worker 时在 Hub 跑的那一批
const nextFill = new Map<string, string[]>();
const batches = new Map<string, Promise<void>>();
const NO_READING = "网关没给额度读数";
const keyOf = (uid: string, gw: string) => `${uid}\n${gw}`;
const bookOf = (uid: string, now: number) => (gw: string) => quotaBookOf(uid, gw, now);

/** 设下一次的代取清单, 变了叫一声 (人员池镜像带它, #1803)。 */
function setNext(k: string, ids: string[] | null): void {
  const was = nextFill.get(k)?.join(",") ?? "";
  if (ids?.length) nextFill.set(k, ids);
  else nextFill.delete(k);
  if (was !== (ids ?? []).join(",")) agentsTouch();
}

/**
 * 读副本补读的结果 (#1803): hxoad 照 Worker 的取法直取单账号额度, 攒一批经 relay 连接交回; 同 Worker 交回的读进读数簿 (读到记读数,
 * 网关回错记失败, 超时连不上上游慢短退避), 都算排过, 计进 quotaFill; 交回的账号从下一次代取清单里去掉 (已经读过)。
 */
export function applyRelayReads(uid: string, reads: readonly AgentsRead[]): void {
  const done = new Map<string, Array<{ outcome: FillOutcome; reason?: string }>>();
  for (const r of reads) {
    let d: { outcome: FillOutcome; reason?: string };
    if (r.q !== undefined) {
      const q = normalizeQuotaAccount(r.q);
      if (!q.accountId) q.accountId = r.accountId;
      if (!q.error && cloudQuotaLeft(q) !== undefined) (rememberQuota(uid, r.gateway, [q], r.at), (d = { outcome: "ok" }));
      else (quotaReadFailed(uid, r.gateway, r.accountId, q.error || NO_READING, false, r.at), (d = { outcome: "hard", reason: q.error || NO_READING }));
    } else {
      const reason = r.error ?? NO_READING;
      quotaReadFailed(uid, r.gateway, r.accountId, reason, r.soft === true, r.at);
      d = { outcome: r.soft ? "soft" : "hard", reason };
    }
    quotaTried(uid, r.gateway, r.accountId, r.at);
    (done.get(r.gateway) ?? (done.set(r.gateway, []), done.get(r.gateway)!)).push(d);
  }
  for (const [gw, list] of done) {
    noteFillBatch(uid, gw, list);
    const k = keyOf(uid, gw);
    const ids = new Set(reads.filter((r) => r.gateway === gw).map((r) => r.accountId));
    setNext(k, (nextFill.get(k) ?? []).filter((id) => !ids.has(id)));
  }
}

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

/** 每个网关该补读的空闲候选 (协议 dueRows)。 */
const dueOf = (uid: string, rows: CtxGatewayAgent[], now = Date.now()) => dueRows(rows, bookOf(uid, now), now);

/**
 * 带额度的人员池调用: got 是这次 Worker 代取到的账号 (null = 没经 Worker)。代取到的当场读进读数簿 (重放, 不出网);
 * 剩下该补的取前 FILL_MAX 个排进下一次的代取清单。没经 Worker 时在 Hub 后台补一批 (同一网关一批跑完才开下一批), 不等它。
 */
export async function fillQuota(uid: string, rows: CtxGatewayAgent[], read: Read, hits: Array<GwHit & { accountId: string }> | null): Promise<void> {
  // Worker 这次交回的: 是上次排下的, 不论还该不该补都当场重放读进读数簿 (按进作用域时的快照, #1808 第三刀)
  const got = hits ? new Set(hits.map((h) => h.accountId)) : null;
  const gwOf = (h: GwHit & { accountId: string }) => h.gw ?? rows.find((a) => a.accountId === h.accountId)?.gateway;
  const now = hits ? settleFills(uid, hits, gwOf, read) : Promise.resolve();
  const due = dueOf(uid, rows);
  if (got) for (const gw of new Set(rows.map((a) => a.gateway))) if (!due.has(gw)) setNext(keyOf(uid, gw), null);
  for (const [gw, list] of due) {
    const k = keyOf(uid, gw);
    if (got) {
      const next = list.filter((a) => !got.has(a.accountId)).slice(0, FILL_MAX);
      // 排过的 QUOTA_RETRY_MS 内不再排: 超时或晚到的不堵在队首, 下一次排后面的
      for (const a of next) quotaTried(uid, gw, a.accountId);
      setNext(k, next.map((a) => a.accountId));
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
  // 没排过的在前, 再按上次排的从早到晚 (#1808): 上回单查超时的不再次次占住这几个名额; 同一账号在飞的读会合并, 不重复打网关 (协议 pickFillRows)
  const at = Date.now();
  const list = pickFillRows(rows, bookOf(uid, at), at);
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

/** 行的额度 (协议 backfillRows): 这次整份读数, 否则读数簿; 都没有时 note 为真写原因。返回用到的读数 (判额度用完用)。 */
export const backfill = (uid: string, rows: CtxGatewayAgent[], whole: Map<string, CloudQuotaAccount>, note: boolean, now = Date.now()): Map<string, CloudQuotaAccount> => backfillRows(rows, whole, bookOf(uid, now), now, note);

// 一帧最多认几个网关的整份
const RELAY_WHOLE_MAX = 16;

/**
 * 读副本直取的整份额度 (#1766): hxoad 照主 DO cachedQuota 取网关整份 /quota, 攒进一批 ctx_relay_quota 交回; 同主 DO 取到后的 seen:
 * 整份取成解除熔断, 记读数, 判越线预警 (额度用完 分组里的 Agent 由 hxoad 按同一份工作区给); 只认颁发人自己的网关。
 */
export async function applyRelayWhole(core: Core, uid: string, list: readonly unknown[], mine: ReadonlySet<string>, now = Date.now()): Promise<void> {
  for (const w of list.slice(0, RELAY_WHOLE_MAX)) {
    const x = (w ?? {}) as Partial<AgentsWhole>;
    if (typeof x.gateway !== "string" || !mine.has(x.gateway) || typeof x.at !== "number" || x.at > now) continue;
    const accounts = normalizeQuotaReport(x.accounts).accounts.filter((a) => a.accountId);
    const out = new Set(Array.isArray(x.out) ? x.out.filter((id): id is string => typeof id === "string") : []);
    noteWholeQuota(uid, x.gateway, true, x.at);
    rememberQuota(uid, x.gateway, accounts, x.at);
    await quotaSeen(core, uid, x.gateway, accounts, x.at, out).catch((e: unknown) => console.warn("额度预警失败:", e));
  }
}
