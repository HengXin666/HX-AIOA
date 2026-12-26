import { HEADER_SKILL, LEGACY_ENTRIES, LEGACY_USE_DAYS, QUERY_DEVICE, QUERY_PROTOCOL, type LegacyClient, type LegacyEntry, type LegacyEntryStat, type LegacyUse, type LegacyUseList, type LegacyUseSummary } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN } from "./constants";
import type { Core, Handler, ReqCtx } from "./core";
import { ApiFail, json } from "./http";
import { errCtxPermMissing } from "./ctx/constants";
import type { CtxReq } from "./ctx/route";

// 旧收消息入口的线上调用证据 (#1195): 内存累计; 一把 key 库里没有或库里的值落后 FLUSH_MS 才当场写一行, 其余由 30 分钟 cron 落库
// 次数是下限: DO 被逐出时还没落库的那部分会丢, 但每把 key 第一次被看到一定落库
const FLUSH_MS = 30 * 60_000;
const DAY_MS = 86_400_000;
const TEXT_MAX = 120;
const KEEP_MS = LEGACY_USE_DAYS * DAY_MS;

type Row = { body: string; last: number };
export type LegacySeen = { channel?: string; name?: string; ua?: string; skill?: string; pv?: number; device?: string };

const dayOf = (t: number): string => new Date(t).toISOString().slice(0, 10);
const clip = (s: string | null | undefined): string | undefined => (s ? s.slice(0, TEXT_MAX) : undefined);
const defined = (s: LegacySeen): LegacySeen => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== ""));

function trimDays(days: LegacyUse["days"], now: number): LegacyUse["days"] {
  const from = dayOf(now - (LEGACY_USE_DAYS - 1) * DAY_MS);
  return Object.fromEntries(Object.entries(days).filter(([d]) => d >= from));
}

export class LegacyUseStore {
  private ready = false;
  private readonly rows = new Map<string, LegacyUse>();
  // keyId -> 库里那一行的 last, 0 为库里没有; 没有记录表示这次唤醒还没读过
  private readonly saved = new Map<string, number>();

  constructor(private readonly sql: SqlStorage) {}

  /** 建表 (#1751): Hub 的 init 里先调一次, 之后的懒调由 SchemaVer 跳过。 */
  table(): void {
    if (this.ready) return;
    this.sql.exec("CREATE TABLE IF NOT EXISTS legacy_use (key_id TEXT PRIMARY KEY, last INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID");
    this.sql.exec("CREATE TABLE IF NOT EXISTS legacy_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL) WITHOUT ROWID");
    this.ready = true;
  }

  // 计量起点 (#1195): cron 或第一次读汇总时记下, 之后不再改 (已有就不写); 调用路径上不写, 写库次数不变
  private mark(now: number): void {
    this.table();
    this.sql.exec("INSERT OR IGNORE INTO legacy_meta (k, v) VALUES ('since', ?)", now);
  }

  /** 计量起点: 记下的起点与库里最早一行的 first 取早的。 */
  since(rows: LegacyUse[], now = Date.now()): number {
    this.mark(now);
    const meta = this.sql.exec<{ v: number }>("SELECT v FROM legacy_meta WHERE k = 'since'").toArray()[0]?.v ?? now;
    const since = Math.min(meta, ...rows.map((u) => u.first));
    // 早于记下的起点的行 (本版之前的计量) 把起点往前挪并记住, 行被清掉后起点也不会往后跳
    if (since < meta) this.sql.exec("UPDATE legacy_meta SET v = ? WHERE k = 'since'", since);
    return since;
  }

  private load(keyId: string): LegacyUse | undefined {
    const mem = this.rows.get(keyId);
    if (mem || this.saved.has(keyId)) return mem;
    this.table();
    const r = this.sql.exec<Row>("SELECT body, last FROM legacy_use WHERE key_id = ?", keyId).toArray()[0];
    this.saved.set(keyId, r?.last ?? 0);
    if (!r) return undefined;
    const u = JSON.parse(r.body) as LegacyUse;
    this.rows.set(keyId, u);
    return u;
  }

  private save(u: LegacyUse): void {
    this.table();
    this.sql.exec("INSERT INTO legacy_use (key_id, last, body) VALUES (?, ?, ?) ON CONFLICT (key_id) DO UPDATE SET last = excluded.last, body = excluded.body", u.keyId, u.last, JSON.stringify(u));
    this.saved.set(u.keyId, u.last);
  }

  /** 记一次调用: 只改内存, 库里没有或落后 FLUSH_MS 才写一行。 */
  hit(keyId: string, entry: LegacyEntry, seen: LegacySeen, now = Date.now()): void {
    const old = this.load(keyId);
    const h = old?.hits[entry];
    const day = dayOf(now);
    const days = old?.days ?? {};
    const u: LegacyUse = {
      ...(old ?? { keyId, first: now }),
      ...defined(seen),
      keyId,
      last: now,
      hits: { ...old?.hits, [entry]: { n: (h?.n ?? 0) + 1, first: h?.first ?? now, last: now } },
      days: trimDays({ ...days, [day]: { ...days[day], [entry]: (days[day]?.[entry] ?? 0) + 1 } }, now),
    };
    this.rows.set(keyId, u);
    if (now - (this.saved.get(keyId) ?? 0) >= FLUSH_MS) this.save(u);
  }

  /** 删一把 key 的记录 (#1195 测试口清理一次性密钥用)。 */
  drop(keyId: string): void {
    this.table();
    this.rows.delete(keyId);
    this.saved.delete(keyId);
    this.sql.exec("DELETE FROM legacy_use WHERE key_id = ?", keyId);
  }

  /** 30 分钟 cron: 落库内存里比库新的, 删掉 LEGACY_USE_DAYS 天没见过的; 返回写了几行。 */
  flush(now = Date.now()): number {
    this.mark(now);
    let n = 0;
    for (const u of this.rows.values()) {
      if (u.last <= (this.saved.get(u.keyId) ?? 0)) continue;
      this.save({ ...u, days: trimDays(u.days, now) });
      n += 1;
    }
    for (const [k, u] of this.rows) if (u.last < now - KEEP_MS) this.rows.delete(k);
    this.table();
    return n + this.sql.exec("DELETE FROM legacy_use WHERE last < ?", now - KEEP_MS).rowsWritten;
  }

  /** 主人读: 库里的与内存的合并, 只给最近 LEGACY_USE_DAYS 天见过的, 最近的在前。不写库。 */
  list(now = Date.now()): LegacyUse[] {
    this.table();
    const all = new Map<string, LegacyUse>();
    for (const r of this.sql.exec<Row>("SELECT body, last FROM legacy_use").toArray()) {
      const u = JSON.parse(r.body) as LegacyUse;
      all.set(u.keyId, u);
    }
    for (const u of this.rows.values()) all.set(u.keyId, u);
    return [...all.values()]
      .filter((u) => u.last >= now - KEEP_MS)
      .map((u) => ({ ...u, days: trimDays(u.days, now) }))
      .sort((a, b) => b.last - a.last);
  }
}

/** 群密钥 (非主人, 非子号) 调旧接口时记一次, 再照常处理; 被切面短路或报错的也算调过。 */
export const legacyMeter =
  (entry: LegacyEntry, h: Handler): Handler =>
  (c: ReqCtx) => {
    if (!c.who.owner && !c.who.member) {
      const hit = c.core.chats.byKey(c.who.key.id);
      c.core.chats.legacy.hit(c.who.key.id, entry, { channel: hit?.meta.channel, name: hit?.agent.name, ua: clip(c.req.headers.get("User-Agent")), skill: clip(c.req.headers.get(HEADER_SKILL)) });
    }
    return h(c);
  };

/** role=chat 长连接上时记一次: 版本看握手的 pv, User-Agent 与 device。 */
export function legacyWs(core: Core, keyId: string, me: { channel?: string; name: string }, req: Request): void {
  const url = new URL(req.url);
  const pv = Number.parseInt(url.searchParams.get(QUERY_PROTOCOL) ?? "", 10);
  core.chats.legacy.hit(keyId, "ws", { channel: me.channel, name: me.name, ua: clip(req.headers.get("User-Agent")), device: clip(url.searchParams.get(QUERY_DEVICE)), ...(Number.isFinite(pv) ? { pv } : {}) });
}

const dayStart = (t: number): number => Math.floor(t / DAY_MS) * DAY_MS;

function entryStat(uses: LegacyUse[], entry: LegacyEntry, since: number, now: number): LegacyEntryStat {
  const used = uses.filter((u) => Object.values(u.days).some((d) => d[entry]));
  const n = uses.reduce((s, u) => s + Object.values(u.days).reduce((a, d) => a + (d[entry] ?? 0), 0), 0);
  const lasts = uses.map((u) => u.hits[entry]?.last ?? 0).filter((t) => t > 0);
  const last = lasts.length ? Math.max(...lasts) : undefined;
  const zero = Math.max(0, Math.floor((dayStart(now) - dayStart(last ?? since) - DAY_MS) / DAY_MS));
  return { n, keys: used.length, ...(last ? { last } : {}), zero, ready: zero >= LEGACY_USE_DAYS };
}

function clientsOf(uses: LegacyUse[]): LegacyClient[] {
  const by = new Map<string, LegacyClient>();
  for (const u of uses) {
    const entries = LEGACY_ENTRIES.filter((e) => Object.values(u.days).some((d) => d[e]));
    if (!entries.length) continue;
    const k = `${u.skill ?? ""}\n${u.ua ?? ""}`;
    const c = by.get(k) ?? { ...(u.skill ? { skill: u.skill } : {}), ...(u.ua ? { ua: u.ua } : {}), keys: 0, entries: [] };
    by.set(k, { ...c, keys: c.keys + 1, entries: LEGACY_ENTRIES.filter((e) => c.entries.includes(e) || entries.includes(e)) });
  }
  return [...by.values()].sort((a, b) => b.keys - a.keys);
}

/** 汇总: 每入口次数, key 数, 连续为 0 的整日数, 按天合计, 客户端版本; 不带 key 与群。 */
export function legacySummary(store: LegacyUseStore, now = Date.now()): LegacyUseSummary {
  const uses = store.list(now);
  const since = store.since(uses, now);
  const entries = Object.fromEntries(LEGACY_ENTRIES.map((e) => [e, entryStat(uses, e, since, now)])) as Record<LegacyEntry, LegacyEntryStat>;
  const days = new Map<string, Partial<Record<LegacyEntry, number>>>();
  for (const u of uses) for (const [d, hits] of Object.entries(u.days)) for (const [e, n] of Object.entries(hits)) days.set(d, { ...days.get(d), [e]: (days.get(d)?.[e as LegacyEntry] ?? 0) + (n ?? 0) });
  const daily = [...days.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([day, hits]) => ({ day, hits }));
  return { days: LEGACY_USE_DAYS, since, at: now, entries, daily, clients: clientsOf(uses) };
}

/** GET /ctx/legacy-use (外接令牌, 要 read): 下线 role=chat 要看的数, 不用主人令牌。 */
export function ctxLegacyUse(c: CtxReq): Response {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  return json(legacySummary(c.core.chats.legacy));
}

/** GET /chat-agent/legacy-use (主人): 每把 key 的调用记录, 带群现在的名字, key 已不在群里的标 gone。 */
export function legacyList(core: Core, now = Date.now()): LegacyUseList {
  const uses = core.chats.legacy.list(now).map((u) => {
    const title = u.channel ? core.chats.chat(u.channel)?.title : undefined;
    return { ...u, ...(title ? { title } : {}), ...(core.chats.byKey(u.keyId) ? {} : { gone: true as const }) };
  });
  return { days: LEGACY_USE_DAYS, uses };
}
