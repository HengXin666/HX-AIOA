// 人员池读副本 (#1803): 主 DO 把颁发人的调度状态与额度读数簿镜像推给 hxoad, hxoad 照 Worker 的方式直取网关 /workspace 与单账号额度;
// CLI 用与主 DO 同一份拼行与读数簿代码合成 GET /ctx/agents 的回应。主 DO 这次要做副本做不了的事 (取整份 /quota, 移出待命池, 有切面) 或取不全时回落 CF 原路。
import { dispatchPickCore, type CtxQuotaFill } from "./agent-pick";
import { FILL_MAX, PICK_FILL_MS, QUOTA_WHOLE_OFF, backfillRows, bookFillView, dueRows, failUntil, pickFillRows, type QuotaBook } from "./agents-book";
import { QUOTA_PENDING, agentBridgeOf, agentKey, betterBridge, gatewayRowsOf, markRowsOf, recycleFree, runningSet, withBridgesOf, type AgentsBridgeGrant, type AgentsGroup, type AgentsRun } from "./agents-rows";
import { normalizeQuotaAccount, normalizeQuotaReport, normalizeWorkspace } from "./cloud-agent-shape";
import type { CtxAgents, CtxGatewayAgent } from "./ctx";
import type { CtxAgentBridge } from "./agent-pool";
import { refusedLive, type CtxAgentRefused, type DispatchFailKind } from "./dispatch-fail";
import type { CloudQuotaAccount } from "./plugin-cloud-agent";
import { cloudQuotaLeft } from "./plugin-cloud-agent-account";

// 补读与单查一次最多等网关这么久 (主 DO 经 Worker 代取同值 QUOTA_WAIT_MS)
export const AGENTS_FILL_WAIT_MS = 8_000;

/** 一个网关的读数簿镜像: rows [账号, 读的时刻, 读数], fails [账号, 原因, 时刻, 退避到], tried [账号, 排过的时刻]; off 是整份 /quota 熔断到哪一刻; next 是主 DO 排下、Worker 下一次要代取的; total / last 是补读结果累计与最近一批 (quotaFill)。 */
export type AgentsBook = { gateway: string; rows: [string, number, CloudQuotaAccount][]; fails: [string, string, number, number][]; tried: [string, number][]; off: number; next: string[]; total: CtxQuotaFill["total"]; last?: CtxQuotaFill["last"] };

/** 主 DO 推给读副本的颁发人调度状态; 时间相关的都带时刻, 合成时按此刻判。 */
export type AgentsMirror = {
  gateways: { id: string; name: string }[];
  bridges: AgentsBridgeGrant[];
  // 有效桥接令牌指着的 Agent (不论范围; 移出待命池跳过它们)
  targets: { gateway: string; agentId: string; expires: number }[];
  refused: { gateway: string; agentId: string; r: CtxAgentRefused }[];
  runs: Record<string, AgentsRun[]>;
  marks: { gateway: string; agentId: string; until: number }[];
  // 移出待命池近期提交过的 (#2009), 到 until 前主 DO 不重移, 副本也不为它回落; 旧主 DO 不带
  recycled?: { gateway: string; agentId: string; until: number }[];
  books: AgentsBook[];
  fails: Record<DispatchFailKind, number>;
  // ctx.dispatch.agents / pick / recycle 对这把令牌只有 core
  core: boolean;
};

/** 读副本这边补读或单查到的一个账号 (hxoad 记着, 攒一批交回主 DO): q 是网关原样回的读数, error 是失败原因, soft 是超时, 连不上或上游慢 (短退避, 同主 DO failKind)。 */
export type AgentsRead = { gateway: string; accountId: string; q?: unknown; error?: string; soft?: boolean; at: number };
/**
 * hxoad 给 CLI 的副本包: 镜像, 每个网关这次取到的工作区 (原样 JSON), 与还没交回主 DO 的补读结果。
 * 带 quota=1 时 (#1766) hxoad 照主 DO cachedQuota 直取整份 /quota: quota 原样 (quotaAt 是取到的时刻), 没等到标 quotaPending (quota 是上一份), 取不到给 quotaError。
 */
export type AgentsSrcGw = { ws?: unknown; wsError?: string; quota?: unknown; quotaAt?: number; quotaPending?: boolean; quotaError?: string };
/** hxoad 交回主 DO 的一份整份额度 (随 ctx_relay_quota): accounts 是网关原样回的 /quota, out 是在 额度用完 分组里的 Agent。 */
export type AgentsWhole = { gateway: string; accounts: unknown; at: number; out?: string[] };
export type AgentsSrc = { mirror: AgentsMirror; gw: Record<string, AgentsSrcGw>; reads?: AgentsRead[] };
export type AgentsQuery = { quota: boolean; pick?: boolean; group?: string; full?: boolean; platform?: string };
/** 要读副本先补读再合成: 每个网关读哪些账号, 最多等多久; stage 是这一轮 (补读 fill, 选人单查 pick), 读完带上它再合成一次。 */
export type AgentsAsk = { stage: "fill" | "pick"; reads: { gateway: string; accountId: string }[]; waitMs: number };
export type AgentsComposed = { reply: CtxAgents } | { fallback: string } | { ask: AgentsAsk };

function bridgesOf(m: AgentsMirror, now: number): Map<string, CtxAgentBridge> {
  const out = new Map<string, CtxAgentBridge>();
  for (const g of m.bridges) {
    if (g.expires <= now) continue;
    const b = agentBridgeOf(g, now);
    const k = agentKey(g.gateway, g.agentId);
    if (betterBridge(b, out.get(k))) out.set(k, b);
  }
  return out;
}

const markOf = (m: AgentsMirror, now: number) => (gateway: string, agentId: string) => {
  const until = m.marks.find((x) => x.gateway === gateway && x.agentId === agentId)?.until;
  return until !== undefined && until > now ? until : undefined;
};

/** 镜像里的读数簿并上副本还没交回的补读 (新的盖旧的): 读到的进读数, 网关回错的进失败, 都算排过。 */
type Book = QuotaBook & Pick<AgentsBook, "off" | "next" | "total" | "last">;
export function booksOf(m: AgentsMirror, reads: readonly AgentsRead[] = []): Map<string, Book> {
  const out = new Map<string, Book>();
  for (const b of m.books) {
    const rows = new Map(b.rows.map(([id, at, q]) => [id, { q, at }]));
    const fails = new Map(b.fails.map(([id, error, at, until]) => [id, { error, at, until }]));
    out.set(b.gateway, { rows, fails, tried: new Map(b.tried), off: b.off, next: b.next, total: b.total, ...(b.last ? { last: b.last } : {}) });
  }
  for (const r of reads) {
    const b = out.get(r.gateway);
    if (!b) continue;
    const rows = b.rows as Map<string, { q: CloudQuotaAccount; at: number }>;
    const fails = b.fails as Map<string, { error: string; at: number; until: number }>;
    const tried = b.tried as Map<string, number>;
    if (r.q !== undefined) {
      const q = normalizeQuotaAccount(r.q);
      if (!q.accountId) q.accountId = r.accountId;
      const ok = !q.error && cloudQuotaLeft(q) !== undefined;
      if (ok && (rows.get(r.accountId)?.at ?? -1) < r.at) rows.set(r.accountId, { q, at: r.at }), fails.delete(r.accountId);
      if (!ok) fails.set(r.accountId, { error: q.error || NO_READING, at: r.at, until: failUntil(r.at, false) });
    } else if (r.error !== undefined) fails.set(r.accountId, { error: r.error, at: r.at, until: failUntil(r.at, r.soft === true) });
    if ((tried.get(r.accountId) ?? -1) < r.at) tried.set(r.accountId, r.at);
    b.next = b.next.filter((id) => id !== r.accountId);
  }
  return out;
}

const NO_READING = "网关没给额度读数";

/** 整份额度 (同主 DO quotaMap 取账号表) 并进这个网关的读数簿 (同主 DO 取到后 rememberQuota: 读得出剩余的记读数, 清失败)。 */
function wholeInto(books: Map<string, Book>, gw: string, raw: unknown, at: number): Map<string, CloudQuotaAccount> {
  const map = new Map(raw === undefined ? [] : normalizeQuotaReport(raw).accounts.filter((a) => a.accountId).map((a) => [a.accountId, a] as const));
  const b = books.get(gw) ?? (books.set(gw, { ...EMPTY, rows: new Map(), fails: new Map(), tried: new Map(), next: [], total: { ...EMPTY.total } }), books.get(gw)!);
  const rows = b.rows as Map<string, { q: CloudQuotaAccount; at: number }>;
  for (const q of map.values()) if (cloudQuotaLeft(q) !== undefined && (rows.get(q.accountId)?.at ?? -1) < at) rows.set(q.accountId, { q, at }), (b.fails as Map<string, unknown>).delete(q.accountId);
  return map;
}
const EMPTY: Book = { rows: new Map(), fails: new Map(), tried: new Map(), off: 0, next: [], total: { ok: 0, hard: 0, soft: 0, late: 0 } };

/**
 * 同主 DO 的 ctx.dispatch.agents core (+ pick 时 ctx.dispatch.pick core 与失败计数)。done 是这次已经让副本读过的轮次:
 * 有该补读的 (主 DO 排下的与到期的) 先要 fill, 选人回填后仍无人可派先要 pick, 都读过再合成; 主 DO 这次要取整份额度或移出待命池时给回落原因。
 */
export function composeAgents(src: AgentsSrc, q: AgentsQuery, now: number, done: ReadonlySet<AgentsAsk["stage"]> = new Set()): AgentsComposed {
  const m = src.mirror;
  if (!m.core) return { fallback: "aop" };
  const bridges = bridgesOf(m, now);
  // #2234: 镜像里的拒接只在冷却里算 (副本可能比主 DO 晚重算)
  const refused = (gw: string, id: string) => m.refused.find((x) => x.gateway === gw && x.agentId === id && refusedLive(x.r, now))?.r;
  const marked = markOf(m, now);
  const books = booksOf(m, src.reads);
  const bookOf = (gw: string) => books.get(gw) ?? EMPTY;
  const withQuota = q.quota || !!q.full;
  const errors: NonNullable<CtxAgents["errors"]> = [];
  const groups: AgentsGroup[] = [];
  const lists: CtxGatewayAgent[][] = [];
  for (const gw of m.gateways) {
    const s = src.gw[gw.id];
    if (!s || s.wsError !== undefined || s.ws === undefined) return { fallback: "ws" };
    const ws = normalizeWorkspace(s.ws);
    const r = gatewayRowsOf(gw, ws, runningSet(m.runs[gw.id] ?? [], now), q.group, q.platform, now);
    withBridgesOf(r.rows, bridges, refused);
    groups.push(...r.groups);
    lists.push(r.rows);
    if (!withQuota) {
      markRowsOf(r.rows, new Map(), marked, now);
      continue;
    }
    // 整份 /quota 没在熔断里: 主 DO 这次会取整份 (记读数, 判越线预警); hxoad 直取到了 (#1766) 就照主 DO 用它, 读数由 hxoad 交回主 DO; 旧 hxoad 或取不到交回主 DO
    let whole = new Map<string, CloudQuotaAccount>();
    if (bookOf(gw.id).off <= now) {
      if (s.quotaError !== undefined || (s.quota === undefined && !s.quotaPending)) return { fallback: "whole" };
      whole = wholeInto(books, gw.id, s.quota, s.quotaAt ?? now);
      if (s.quotaPending) errors.push({ gateway: gw.id, error: QUOTA_PENDING });
    } else errors.push({ gateway: gw.id, error: QUOTA_WHOLE_OFF });
    const out = markRowsOf(r.rows, backfillRows(r.rows, whole, bookOf, now, true), marked, now);
    if (out.length) {
      const want = new Set(out);
      const bridged = new Set(m.targets.filter((g) => g.gateway === gw.id && g.expires > now).map((g) => g.agentId));
      const running = (m.runs[gw.id] ?? []).filter((x) => now <= x.until);
      const held = new Set((m.recycled ?? []).filter((x) => x.gateway === gw.id && x.until > now).map((x) => x.agentId));
      if (ws.agents.some((a) => recycleFree(ws, ws.groups, a, want, bridged, running, held))) return { fallback: "recycle" };
    }
  }
  const all = lists.flat();
  if (withQuota) {
    if (!done.has("fill")) {
      const due = dueRows(all, bookOf, now);
      const reads: AgentsAsk["reads"] = [];
      for (const gw of m.gateways) {
        const next = bookOf(gw.id).next;
        const more = (due.get(gw.id) ?? []).filter((a) => !next.includes(a.accountId)).slice(0, FILL_MAX);
        reads.push(...next.map((accountId) => ({ gateway: gw.id, accountId })), ...more.map((a) => ({ gateway: gw.id, accountId: a.accountId })));
      }
      if (reads.length) return { ask: { stage: "fill", reads, waitMs: AGENTS_FILL_WAIT_MS } };
    }
    // 补读到的先回填 (同主 DO 读完从读数簿回填), 选人单查到的再补, 两次用到的读数一起判额度用完
    const used = lists.map((rows) => backfillRows(rows, new Map(), bookOf, now, false));
    if (q.pick && !done.has("pick")) {
      const list = pickFillRows(all, bookOf, now);
      if (list.length) return { ask: { stage: "pick", reads: list.map((a) => ({ gateway: a.gateway, accountId: a.accountId })), waitMs: PICK_FILL_MS } };
    }
    lists.forEach((rows, i) => markRowsOf(rows, new Map([...used[i]!, ...backfillRows(rows, new Map(), bookOf, now, false)]), marked, now));
  }
  const agents = all.filter((a) => !q.full || a.quotaFull === true);
  // 补读概况 (#1808 第三刀): 同主 DO, 每个有行的网关读数簿几条, 退避与刚排过几个, 累计与最近一批
  const quotaFill: CtxQuotaFill[] = withQuota ? [...new Set(all.map((a) => a.gateway))].map((gateway) => { const b = bookOf(gateway); return { gateway, ...bookFillView(b, now), total: { ...b.total }, ...(b.last ? { last: b.last } : {}) }; }) : [];
  const reply: CtxAgents = { agents, ...(groups.length ? { groups } : {}), ...(errors.length ? { errors } : {}), ...(quotaFill.length ? { quotaFill } : {}) };
  return { reply: q.pick ? { ...reply, ...dispatchPickCore(reply.agents), fails: m.fails } : reply };
}
