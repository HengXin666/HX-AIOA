import { CTX_DEFAULT_LIMIT, CTX_MAX_LIMIT, CTX_Q, CTX_SEARCH_SCAN_HEADER, ctxSearchScanText, type CtxMsg, type CtxMsgKind, type CtxSearchScan, type Envelope } from "@hx-aioa/protocol";
import { CODE_RATE_LIMITED, ERR_RATE } from "../constants";
import { ApiFail, clampInt } from "../http";
import { ctxRooms } from "./access";
import { CTX_SEARCH_DAYS, CTX_SEARCH_PAGE_MAX, CTX_SEARCH_PAGE_MIN, CTX_SEARCH_PER_MIN, CTX_SEARCH_SCAN, DAY_MS, LIST_SEP, NEG } from "./constants";
import { bad, guardedReader, noteRead, timeOf, topicsBefore } from "./read";
import type { CtxReq } from "./route";
import { outOf } from "./view";

const RATE_KEY = "search:";
const ERR_TIME = "after / before 需为毫秒或 ISO 8601 时间";
const WS_RE = /\s+/;
const WHAT_SEARCH = "搜索";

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

type Lane = { room: string; buf: Envelope[]; before: number; page: number; done: boolean };
// 扫了多少行, 是不是因为读满预算停的 (#21337 读副本据此判新消息会不会改结果)
type Scanned = { read: number; budget: boolean };

/** 各群按 seq 从新往旧归并, 每群按 (grp, seq) 索引分页读, 页从小翻倍; 读满 CTX_SEARCH_SCAN 行或早于 floor 就停。 */
function* newest(c: CtxReq, rooms: string[], floor: number, st: Scanned): Generator<Envelope> {
  const lanes: Lane[] = rooms.map((room) => ({ room, buf: [], before: Number.MAX_SAFE_INTEGER, page: CTX_SEARCH_PAGE_MIN, done: false }));
  let read = 0;
  for (;;) {
    for (const l of lanes) {
      if (l.buf.length || l.done) continue;
      const want = Math.min(l.page, CTX_SEARCH_SCAN - read);
      // 读行预算用完时还有群没读完, 再往下就不是严格从新到旧了
      if (want <= 0) {
        st.budget = true;
        return;
      }
      l.buf = c.core.store.groupBefore(l.room, l.before, want, true);
      read += l.buf.length;
      st.read = read;
      l.done = l.buf.length < want;
      l.before = l.buf[0]?.seq ?? 0;
      l.page = Math.min(l.page * 2, CTX_SEARCH_PAGE_MAX);
    }
    let top: Lane | undefined;
    for (const l of lanes) if (l.buf.length && (!top || l.buf.at(-1)!.seq > top.buf.at(-1)!.seq)) top = l;
    if (!top) return;
    const ev = top.buf.pop()!;
    if (ev.ts < floor) {
      top.buf = [];
      top.done = true;
      continue;
    }
    yield ev;
  }
}

/** 最近 30 天从新往旧扫: 先过滤器, 再按 narrow 条件匹配, 凑够最新 limit 条就停。 */
export async function search(c: CtxReq, now = Date.now()): Promise<Response> {
  if (!c.core.ctx.allow(RATE_KEY + c.grant.id, now, CTX_SEARCH_PER_MIN)) throw new ApiFail(429, CODE_RATE_LIMITED, ERR_RATE);
  const sp = c.url.searchParams;
  const rd = await guardedReader(c);
  const q = narrow(sp.get(CTX_Q.q)?.toLowerCase() ?? null, WS_RE);
  const room = narrow(sp.get(CTX_Q.room), LIST_SEP);
  const from = narrow(sp.get(CTX_Q.from), LIST_SEP);
  const has = narrow(sp.get(CTX_Q.has), LIST_SEP);
  const after = timeArg(sp.get(CTX_Q.after));
  const before = timeArg(sp.get(CTX_Q.before));
  const limit = clampInt(sp.get(CTX_Q.limit), CTX_DEFAULT_LIMIT, CTX_MAX_LIMIT) || CTX_DEFAULT_LIMIT;
  const floor = Math.max(now - CTX_SEARCH_DAYS * DAY_MS, after ?? 0);
  const rooms = ctxRooms(c.core, c.grant).filter((r) => rd.sees(r) && pass(room, (v) => v === r));
  const hits: CtxMsg[] = [];
  // 议题范围只搜它的议题 (#844): 议题里的消息不在群流
  const only = rd.topicsOnly;
  const st: Scanned = { read: 0, budget: false };
  const scan = only ? (rooms.length ? topicsBefore(rd, only, Number.MAX_SAFE_INTEGER, CTX_SEARCH_SCAN).filter((e) => e.ts >= floor).reverse() : []) : newest(c, rooms, floor, st);
  for (const ev of scan) {
    if (before !== undefined && ev.ts >= before) continue;
    const m = rd.msg(ev);
    if (!m) continue;
    const h = hay(m);
    const ok = pass(q, (t) => h.includes(t)) && (!q.pos.length || q.pos.every((t) => h.includes(t))) && pass(from, (v) => v === m.from || v === m.name) && pass(has, (v) => HAS[v]?.(m) ?? false);
    if (ok && hits.push(m) >= limit) break;
  }
  const text = sp.get(CTX_Q.q);
  for (const r of new Set(hits.map((m) => m.room))) noteRead(rd, r, `${WHAT_SEARCH} "${text ?? ""}"`);
  const res = rd.page(hits.reverse(), outOf(c.url), text ? { q: text } : {});
  const meta: CtxSearchScan = {
    end: hits.length >= limit ? "limit" : st.budget ? "budget" : "floor",
    read: st.read,
    oldest: hits.length ? Math.min(...hits.map((m) => m.ts)) : 0,
    scoped: !!only || !!rd.guard?.tasks.length,
  };
  res.headers.set(CTX_SEARCH_SCAN_HEADER, ctxSearchScanText(meta));
  return res;
}
