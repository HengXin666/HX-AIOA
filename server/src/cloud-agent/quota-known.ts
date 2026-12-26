import { cloudQuotaLeft, type CloudQuotaAccount } from "@hx-aioa/protocol";

// 额度读数簿 (#1783, #1808): 所有取额度的入口读到的账号读数都记这里, 人员池只从这里回填; 按 (颁发人, 网关) 一本,
// 内存一份, Hub SQLite 每本一行 (整本 JSON), 有新读数时最多 FLUSH_MS 写一次, Hub 回收后第一次用到读一行接上
export const QUOTA_KNOWN_MS = 6 * 3_600_000;
// 读数超过这么久就该顺带补读 (还在 QUOTA_KNOWN_MS 内照样回填)
export const QUOTA_REFRESH_MS = 3 * 3_600_000;
// 读失败的账号这么久内不再补读 (Muse 要开网页端, 403 出口被拦等), 列表直接写原因
export const QUOTA_FAIL_MS = 2 * 3_600_000;
// 整份 /quota 失败或超时一次, 这么久内不再取整份 (BotArk 一次打全部账号的上游, ~700 个时 30/60 秒都回不来)
export const QUOTA_WHOLE_OFF_MS = 30 * 60_000;
// 有新读数时最多这么久写一行 (#1808 第三刀从 10 分钟改 1 分钟: 部署与回收会丢掉没落库的读数; 一本一分钟最多一次写)
export const QUOTA_FLUSH_MS = 60_000;
// 排进补读后这么久内不再排 (#1808 线上: 超时不记失败, 同一批每次都排在最前, 后面的永远轮不到), 让补读按队轮转
export const QUOTA_RETRY_MS = 10 * 60_000;
const KNOWN_MAX = 4096;
const TABLE = "ctx_quota_book";

// 补读的每种结果 (#1808 第三刀, ctx pool 的 quotaFill 看): ok 读到; hard 网关明说的错或没读数 (退避 2 小时); soft 超时/连不上/408/429/502/504 (退避 QUOTA_RETRY_MS); late Worker 列表没等到, 后台送回
export type FillOutcome = "ok" | "hard" | "soft" | "late";
export type FillTally = Record<FillOutcome, number>;
const zero = (): FillTally => ({ ok: 0, hard: 0, soft: 0, late: 0 });
type Last = { at: number; tally: FillTally; msMax: number; reasons: Record<string, number> };
type Book = { rows: Map<string, { q: CloudQuotaAccount; at: number }>; fails: Map<string, { error: string; at: number; until: number }>; tried: Map<string, number>; total: FillTally; last?: Last; flushed: number; dirty: boolean };
const books = new Map<string, Book>();
const wholeOff = new Map<string, number>();
let sql: SqlStorage | null = null;
const keyOf = (uid: string, gw: string) => `${uid}\n${gw}`;

/** Hub 唤醒时绑上它的 SQLite (CtxStore 构造); 不绑只在内存。 */
export function bindQuotaBook(s: SqlStorage): void {
  s.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID`);
  sql = s;
  books.clear();
}

function load(k: string, now: number): Book["rows"] {
  const rows: Book["rows"] = new Map();
  const v = sql?.exec<{ v: string }>(`SELECT v FROM ${TABLE} WHERE k = ?`, k).toArray()[0]?.v;
  try {
    for (const [id, at, q] of v ? (JSON.parse(v) as [string, number, CloudQuotaAccount][]) : []) if (now - at < QUOTA_KNOWN_MS) rows.set(id, { q, at });
  } catch {
    rows.clear();
  }
  return rows;
}

function bookOf(uid: string, gw: string, now: number): Book {
  const k = keyOf(uid, gw);
  let b = books.get(k);
  if (!b) books.set(k, (b = { rows: load(k, now), fails: new Map(), tried: new Map(), total: zero(), flushed: 0, dirty: false }));
  return b;
}

function flush(uid: string, gw: string, b: Book, now: number): void {
  if (!sql || !b.dirty || now - b.flushed < QUOTA_FLUSH_MS) return;
  const v = JSON.stringify([...b.rows].filter(([, r]) => now - r.at < QUOTA_KNOWN_MS).map(([id, r]) => [id, r.at, r.q]));
  sql.exec(`INSERT INTO ${TABLE} (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`, keyOf(uid, gw), v);
  b.flushed = now;
  b.dirty = false;
}

/** 记下读得出剩余的读数 (出错或没有读数的不记), 清掉这个账号的失败记录; 超过上限丢最早记的。 */
export function rememberQuota(uid: string, gw: string, list: Iterable<CloudQuotaAccount>, now = Date.now()): void {
  const b = bookOf(uid, gw, now);
  for (const q of list) {
    if (!q.accountId || cloudQuotaLeft(q) === undefined) continue;
    b.rows.delete(q.accountId);
    b.rows.set(q.accountId, { q, at: now });
    b.fails.delete(q.accountId);
    b.dirty = true;
    if (b.rows.size > KNOWN_MAX) b.rows.delete(b.rows.keys().next().value as string);
  }
  flush(uid, gw, b, now);
}

// 网关回这几种是上游慢或出口在切, 不是账号本身的问题 (#1808 第三刀): 短退避; 503 不算 (BotArk 用它说 Muse 要先开网页端这类账号问题)
const SOFT_STATUS = /返回 (408|429|502|504)$/;

/** 读失败归类: 超时, 连不上, 上游慢 (soft); 网关明说的错 (hard)。 */
export function failKind(e: unknown): { soft: boolean; reason: string } {
  const msg = e instanceof Error ? e.message : String(e);
  return { soft: !!(e as { timedOut?: boolean }).timedOut || msg.startsWith("连不上云端") || SOFT_STATUS.test(msg), reason: msg };
}

/** 记一批补读结果 (只在内存): 累计与最近一批, 失败原因计数。 */
export function noteFillBatch(uid: string, gw: string, list: Array<{ outcome: FillOutcome; ms?: number; reason?: string }>, now = Date.now()): void {
  if (!list.length) return;
  const b = bookOf(uid, gw, now);
  const last: Last = { at: now, tally: zero(), msMax: 0, reasons: {} };
  for (const x of list) {
    last.tally[x.outcome]++;
    b.total[x.outcome]++;
    if (x.ms !== undefined) last.msMax = Math.max(last.msMax, x.ms);
    const r = x.reason?.replace(/\/accounts\/[^/\s]+\//, "/accounts/*/").slice(0, 60);
    if (r) last.reasons[r] = (last.reasons[r] ?? 0) + 1;
  }
  b.last = last;
}

export type QuotaFillView = { known: number; failing: number; softFailing: number; tried: number; oldestMin?: number; total: FillTally; last?: Last };
/** 这本读数簿的补读概况: 读数数, 退避中的 (其中短退避的), 刚排过的, 最旧读数几分钟前, 累计与最近一批结果。 */
export function quotaFillView(uid: string, gw: string, now = Date.now()): QuotaFillView {
  const b = bookOf(uid, gw, now);
  const rows = [...b.rows.values()].filter((r) => now - r.at < QUOTA_KNOWN_MS);
  const fails = [...b.fails.values()].filter((f) => now < f.until);
  const oldest = rows.reduce((m, r) => Math.min(m, r.at), now);
  return { known: rows.length, failing: fails.length, softFailing: fails.filter((f) => f.until - f.at <= QUOTA_RETRY_MS).length, tried: [...b.tried.values()].filter((at) => now - at < QUOTA_RETRY_MS).length, ...(rows.length ? { oldestMin: Math.round((now - oldest) / 60_000) } : {}), total: { ...b.total }, ...(b.last ? { last: b.last } : {}) };
}

/** 补读失败: 记原因; soft (超时, 连不上, 上游慢) QUOTA_RETRY_MS 内不再补读, 其余 QUOTA_FAIL_MS。 */
export function quotaReadFailed(uid: string, gw: string, accountId: string, error: string, soft = false, now = Date.now()): void {
  bookOf(uid, gw, now).fails.set(accountId, { error, at: now, until: now + (soft ? QUOTA_RETRY_MS : QUOTA_FAIL_MS) });
}

/** 排进了补读 (结果可能晚到或超时): QUOTA_RETRY_MS 内不再排。 */
export function quotaTried(uid: string, gw: string, accountId: string, now = Date.now()): void {
  bookOf(uid, gw, now).tried.set(accountId, now);
}

/** 上次排进补读的时刻, 没排过给 0 (越小越该先排)。 */
export const quotaTriedAt = (uid: string, gw: string, accountId: string, now = Date.now()): number => bookOf(uid, gw, now).tried.get(accountId) ?? 0;

/** QUOTA_KNOWN_MS 内的最近读数; 过期的顺手删掉。 */
export function knownQuota(uid: string, gw: string, accountId: string, now = Date.now()): CloudQuotaAccount | undefined {
  const b = bookOf(uid, gw, now);
  const hit = b.rows.get(accountId);
  if (!hit) return undefined;
  if (now - hit.at < QUOTA_KNOWN_MS) return hit.q;
  b.rows.delete(accountId);
  return undefined;
}

/** 近期补读失败的原因; 没失败或已过退避给 undefined。 */
export function quotaFailText(uid: string, gw: string, accountId: string, now = Date.now()): string | undefined {
  const f = bookOf(uid, gw, now).fails.get(accountId);
  return f && now < f.until ? f.error : undefined;
}

/** 该补读的时刻: 没读数或读数超过 QUOTA_REFRESH_MS, 且不在失败退避里, 也不是刚排过的; 不该补给 undefined, 越小越该先补。 */
export function quotaDueAt(uid: string, gw: string, accountId: string, now = Date.now()): number | undefined {
  if (quotaFailText(uid, gw, accountId, now) !== undefined) return undefined;
  const b = bookOf(uid, gw, now);
  const tried = b.tried.get(accountId);
  if (tried !== undefined && now - tried < QUOTA_RETRY_MS) return undefined;
  const at = b.rows.get(accountId)?.at;
  if (at === undefined) return 0;
  return now - at >= QUOTA_REFRESH_MS ? at : undefined;
}

/** 整份 /quota 的结果: 失败记熔断, 成功解除。 */
export function noteWholeQuota(uid: string, gw: string, ok: boolean, now = Date.now()): void {
  if (ok) wholeOff.delete(keyOf(uid, gw));
  else wholeOff.set(keyOf(uid, gw), now + QUOTA_WHOLE_OFF_MS);
}

/** 整份 /quota 在熔断里: 人员池不取整份, 改逐个补读。 */
export const wholeQuotaOff = (uid: string, gw: string, now = Date.now()): boolean => (wholeOff.get(keyOf(uid, gw)) ?? 0) > now;

/** 单测用: 相当于 Hub 被回收 (内存清空, SQLite 还在)。 */
export const resetKnownQuota = () => (books.clear(), wholeOff.clear());
