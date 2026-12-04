import { CTX_DEFAULT_LIMIT, CTX_MAX_LIMIT, CTX_Q, type CtxMsg, type CtxMsgKind, type Envelope } from "@hx-aioa/protocol";
import { clampInt } from "../http";
import { ctxRooms } from "./access";
import { CTX_SEARCH_DAYS, CTX_SEARCH_SCAN, DAY_MS, LIST_SEP, NEG } from "./constants";
import { bad, timeOf } from "./read";
import type { CtxReq } from "./route";
import { CtxReader, outOf } from "./view";

// DO 的 SQLite 每条语句最多绑 100 个参数
const SQL_BIND_CHUNK = 90;
const ERR_TIME = "after / before 需为毫秒或 ISO 8601 时间";
const WS_RE = /\s+/;

type Narrow = { pos: string[]; neg: string[] };

function narrow(raw: string | null, sep: string | RegExp): Narrow {
  const out: Narrow = { pos: [], neg: [] };
  for (const t of (raw ?? "").split(sep).map((s) => s.trim()).filter(Boolean)) {
    if (t.startsWith(NEG) && t.length > NEG.length) out.neg.push(t.slice(NEG.length));
    else out.pos.push(t);
  }
  return out;
}

const pass = (n: Narrow, hit: (v: string) => boolean): boolean => (!n.pos.length || n.pos.some(hit)) && !n.neg.some(hit);

const HAS: Record<string, (m: CtxMsg) => boolean> = {
  file: (m) => m.kind === "file",
  image: (m) => m.kind === "image",
  card: (m) => (["card", "feed", "mail"] as CtxMsgKind[]).includes(m.kind),
  bundle: (m) => m.kind === "bundle",
  quote: (m) => !!m.quote,
};

// 只在过滤后的内容里找: mask 只剩占位, redact 的部分已被换掉
const hay = (m: CtxMsg): string => [m.text, m.attach?.summary ?? "", ...(m.bundle?.head.map((h) => h.text) ?? [])].join("\n").toLowerCase();

function timeArg(raw: string | null): number | undefined {
  if (raw === null) return undefined;
  const t = timeOf(raw);
  if (t === null) throw bad(ERR_TIME);
  return t;
}

function recentIn(c: CtxReq, rooms: string[]): Envelope[] {
  const out: Envelope[] = [];
  for (let i = 0; i < rooms.length; i += SQL_BIND_CHUNK) out.push(...c.core.store.recentIn(rooms.slice(i, i + SQL_BIND_CHUNK), CTX_SEARCH_SCAN));
  return out.sort((a, b) => a.seq - b.seq).slice(-CTX_SEARCH_SCAN);
}

/** 最近 30 天扫描: 先过滤器, 再按 narrow 条件匹配, 取最新 limit 条。 */
export function search(c: CtxReq, now = Date.now()): Response {
  const sp = c.url.searchParams;
  const rd = new CtxReader(c.core, c.grant);
  const q = narrow(sp.get(CTX_Q.q)?.toLowerCase() ?? null, WS_RE);
  const room = narrow(sp.get(CTX_Q.room), LIST_SEP);
  const from = narrow(sp.get(CTX_Q.from), LIST_SEP);
  const has = narrow(sp.get(CTX_Q.has), LIST_SEP);
  const after = timeArg(sp.get(CTX_Q.after));
  const before = timeArg(sp.get(CTX_Q.before));
  const limit = clampInt(sp.get(CTX_Q.limit), CTX_DEFAULT_LIMIT, CTX_MAX_LIMIT) || CTX_DEFAULT_LIMIT;
  const floor = Math.max(now - CTX_SEARCH_DAYS * DAY_MS, after ?? 0);
  const rooms = ctxRooms(c.core, c.grant).filter((r) => pass(room, (v) => v === r));
  const evs = recentIn(c, rooms).filter((ev) => ev.ts >= floor && (before === undefined || ev.ts < before));
  const hits = rd.all(evs).filter((m) => {
    const h = hay(m);
    return pass(q, (t) => h.includes(t)) && (!q.pos.length || q.pos.every((t) => h.includes(t))) && pass(from, (v) => v === m.from || v === m.name) && pass(has, (v) => HAS[v]?.(m) ?? false);
  });
  const text = sp.get(CTX_Q.q);
  return rd.page(hits.slice(-limit), outOf(c.url), text ? { q: text } : {});
}
