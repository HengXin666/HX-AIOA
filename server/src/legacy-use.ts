import { HEADER_SKILL, LEGACY_USE_DAYS, QUERY_DEVICE, QUERY_PROTOCOL, type LegacyEntry, type LegacyUse, type LegacyUseList } from "@hx-aioa/protocol";
import type { Core, Handler, ReqCtx } from "./core";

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

  private table(): void {
    if (this.ready) return;
    this.sql.exec("CREATE TABLE IF NOT EXISTS legacy_use (key_id TEXT PRIMARY KEY, last INTEGER NOT NULL, body TEXT NOT NULL) WITHOUT ROWID");
    this.ready = true;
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

  /** 30 分钟 cron: 落库内存里比库新的, 删掉 LEGACY_USE_DAYS 天没见过的; 返回写了几行。 */
  flush(now = Date.now()): number {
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

/** GET /chat-agent/legacy-use (主人): 每把 key 的调用记录, 带群现在的名字, key 已不在群里的标 gone。 */
export function legacyList(core: Core, now = Date.now()): LegacyUseList {
  const uses = core.chats.legacy.list(now).map((u) => {
    const title = u.channel ? core.chats.chat(u.channel)?.title : undefined;
    return { ...u, ...(title ? { title } : {}), ...(core.chats.byKey(u.keyId) ? {} : { gone: true as const }) };
  });
  return { days: LEGACY_USE_DAYS, uses };
}
