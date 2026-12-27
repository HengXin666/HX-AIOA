import { type CfPluginUse, type CfSeen, type CfSeenEntry, type CfSqlGap, type CfSqlHour, type CfSqlRest, type CfSqlRestores, type CfSqlRow, type CfSqlWho, PLUGIN_WRITE_QUOTA, CTX_RELAY_FALLBACK_HEADER, CTX_RELAY_FALLBACK_RE, CTX_WAIT_CALLER_HEADER, CTX_WAIT_CALLERS, CTX_STREAM_Q, PATH_CTX_STREAM } from "@hx-aioa/protocol";
import { AsyncLocalStorage } from "node:async_hooks";

// SQL 计量的当天那份与纯函数 (#1387 从 sql-meter.ts 拆出): 存的形状, 跨天入口记录, 插件合计, 恢复来源, 丢段, 其他按入口拆, 边缘缓存
const DAY_MS = 86_400_000;
const OTHER = "其他";
const GAPS_KEEP = 48;
const OTHER_TOP = 20;

type Acc = { n: number; r: number; w: number; ret?: number };
type SqlMeterRow = CfSqlRow;
// putAt: 上次落库的时间, 跟着边缘缓存走, 新唤醒也知道多久没落库了
// #1387: at 上次并入的时间; byEntry 按入口准确合计; restores 从哪接上的; gaps 从库里接上时丢的时段; rest 语句行溢出按入口 (#1493)
// frozenTo / frozenMiss 只在边缘那份上 (#2030): 这之前的小时桶另存一格, 读回时没接上就从库里那份补
export type Saved = { day: string; since: number; wakes: number; entries: Record<string, number>; rows: SqlMeterRow[]; ms?: Record<string, number>; putAt?: number; putP?: number; hours?: Record<string, CfSqlHour>; at?: number; byEntry?: Record<string, Acc>; restores?: CfSqlRestores; gaps?: CfSqlGap[]; rest?: Record<string, CfSqlRest>; byWho?: Record<string, CfSqlWho>; tapeP?: number; frozenTo?: number; frozenMiss?: boolean };
/** 边缘缓存 (测试可换)。 */
export type MeterEdge = { get(url: string): Promise<Saved | null>; put(url: string, s: Saved): Promise<void> };

export const stamp = (s: Saved) => s.at ?? s.putAt ?? 0;
/** 累计进度 (#1396): 唤醒 + 行读 + 行写 (含溢出 rest, #1493), 只增不减; 边缘缓存不一致时比它挑不回退的那份。 */
export const progress = (s: Saved) => s.wakes + [...s.rows, ...Object.values(s.rest ?? {})].reduce((n, x) => n + x.r + x.w, 0);
// #1663: 离上次落库累计行读写 (progress, putP 记落库时的) 涨这么多也落: 边缘缓存两格都丢时只能从库里接, 丢的是上次落库后这段;
// 只按时间落时一段大读整段丢进 lost (2026-12-26 05 UTC 一段 9.7 分钟), 按量后每段最多约这么多行。满载约 1.4M 行读/天, 多落 <= 约 180 行写/天
export const PERSIST_ROWS = 8_000;
/** 该落库了: 离上次落库够久, 或累计行读写涨够了 (#1663)。 */
export const due = (s: Saved, now: number, ms: number, rows: number) => now - (s.putAt ?? 0) >= ms || progress(s) - (s.putP ?? 0) >= rows;

/** 请求路径归一: 长 id, 数字, 编码过的段换成占位, 免得一条路径一行。 */
export function pathKey(method: string, path: string): string {
  const p = path
    .split("/")
    .map((seg) => (/^\d+$/.test(seg) ? ":n" : seg.includes("%") || seg.length > 24 || /[0-9a-f]{12,}/i.test(seg) ? ":id" : seg))
    .join("/");
  return `${method} ${p}`;
}

// 请求入口按 User-Agent 标客户端 (#1471): 浏览器不标, 其余带后缀, 小时计量里直接看出是安卓, 命令行还是脚本在打
// hxoad 读副本自己去 Hub 取数 (#21337) 标 "副本"
const CLIENT_TAGS: readonly [RegExp, string][] = [[/hxaioa-cli\//, "cli"], [/hxoad-relay\//, "副本"], [/okhttp/i, "安卓"], [/Mozilla\//, ""]];
const API_TAG = "接口";
const AGENTS_WHY = "agents_";
const CLI_VER_RE = /hxaioa-cli\/(\d{1,3}\.\d{1,3}\.\d{1,3})/;
const PUSH_WHY = "push_";
// Worker 交 Hub 的内部头 (hxoa/push-worker.ts 设): 推送是哪个连接
export const PUSH_CONN_HEADER = "X-Aioa-Push-Conn";
const PUSH_CONN_RE = /^[\w-]{1,8}$/;
// 认不出的客户端再带 UA 首个产品名 (#1669): 定频轮询能按程序认出来; 不带版本, 限长, 入口种类有界
const UA_NAME_MAX = 24;
const NO_UA = "无UA";

const uaName = (ua: string | null): string => (ua ?? "").trim().split(/[\s/;(]/, 1)[0]!.replace(/[^\w.-]/g, "").slice(0, UA_NAME_MAX) || NO_UA;

/** User-Agent 归到客户端标记; 浏览器为空串, 认不出的记 "接口 <产品名>"。 */
export function clientTag(ua: string | null): string {
  for (const [re, tag] of CLIENT_TAGS) if (re.test(ua ?? "")) return tag;
  return `${API_TAG} ${uaName(ua)}`;
}

/** HTTP 入口名: 归一后的路径, 非浏览器加 " · 客户端"。 */
export const fetchKey = (req: Request): string => routeKey(pathKey(req.method, new URL(req.url).pathname), req);

// /ctx/stream 分开怎么连的 (#2198), 只给认不出的程序 (命令行已按等待的调用方分开): hxoad 读副本 (relay=1, 带接入前 8 位), 别的 WS, 长轮询; 种类有界
const CONN8_RE = /^[\w-]{1,8}/;

/** /ctx/stream 的连法后缀, 别的路径空串。 */
export function streamMode(req: Request): string {
  const url = new URL(req.url);
  if (url.pathname !== PATH_CTX_STREAM) return "";
  if (url.searchParams.get(CTX_STREAM_Q.relay) === "1") {
    const conn = (url.searchParams.get(CTX_STREAM_Q.hxoa) ?? "").match(CONN8_RE)?.[0];
    return ` · relay${conn ? ` · ${conn}` : ""}`;
  }
  return req.headers.get("Upgrade")?.toLowerCase() === "websocket" ? " · ws" : " · poll";
}

/** 入口名带上客户端标记 (路由匹配后改名时也带, 免得标记丢掉)。 */
export function routeKey(key: string, req: Request): string {
  const tag = clientTag(req.headers.get("User-Agent"));
  // 读副本答不了改走 CF 的 (#21337) 再带上原因, 按原因看回落了多少
  const why = req.headers.get(CTX_RELAY_FALLBACK_HEADER) ?? "";
  const caller = req.headers.get(CTX_WAIT_CALLER_HEADER) ?? "";
  // 等待的调用方 (#1837): 只认协议里那几种, 入口种类有界
  const base = (tag ? `${key} · ${tag}` : key) + (tag.startsWith(API_TAG) ? streamMode(req) : "");
  const out = (CTX_WAIT_CALLERS as readonly string[]).includes(caller) ? `${base} · ${caller}` : base;
  if (!CTX_RELAY_FALLBACK_RE.test(why)) return out;
  // 人员池回落 (#2019) 再带命令行版本: agents_whole 多是旧命令行 / 旧 hxoad 没直取整份, 按版本认出该升级谁; 版本只取数字点号, 入口种类有界
  const ver = why.startsWith(AGENTS_WHY) ? (req.headers.get("User-Agent") ?? "").match(CLI_VER_RE)?.[1] : undefined;
  // hxoad 推送进 Hub (#23241) 再带连接前 8 位: 按哪台 hxoad 撑醒拆; 连接数有界
  const conn = why.startsWith(PUSH_WHY) ? (req.headers.get(PUSH_CONN_HEADER) ?? "").match(PUSH_CONN_RE)?.[0] : undefined;
  return `${out} · 回落 ${why}${ver ? ` · ${ver}` : ""}${conn ? ` · ${conn}` : ""}`;
}

/** 入口记录并上一天的次数: 次数加, 最后一天取新的 (#1193)。不改入参。 */
export function seenWith(base: Record<string, CfSeenEntry>, day: string, entries: Record<string, number>): Record<string, CfSeenEntry> {
  const out: Record<string, CfSeenEntry> = { ...base };
  for (const [k, n] of Object.entries(entries)) {
    if (!n) continue;
    const o = out[k];
    out[k] = { last: o && o.last > day ? o.last : day, n: (o?.n ?? 0) + n };
  }
  return out;
}

/** 几个实例的入口记录并成一份: 实例名前缀同 mergeReports, since 取最早。 */
export function mergeSeen(parts: { name: string; seen?: CfSeen }[], tag: (name: string, k: string) => string): CfSeen | undefined {
  const have = parts.filter((p) => p.seen);
  if (!have.length) return undefined;
  const entries: Record<string, CfSeenEntry> = {};
  for (const p of have) for (const [k, v] of Object.entries(p.seen!.entries)) entries[p.name ? tag(p.name, k) : k] = v;
  return { since: have.map((p) => p.seen!.since).sort()[0]!, entries };
}

/** 按插件合计 (#1191): 带 plugin 的行加起来, 写行超每日配额的标 over (先只记不拦)。 */
export function pluginUse(rows: SqlMeterRow[], quota = PLUGIN_WRITE_QUOTA): CfPluginUse[] {
  const m = new Map<string, CfPluginUse>();
  for (const r of rows) {
    if (!r.plugin) continue;
    const u = m.get(r.plugin) ?? { id: r.plugin, n: 0, r: 0, w: 0, quota, over: false };
    u.n += r.n;
    u.r += r.r;
    u.w += r.w;
    u.over = u.w > quota;
    m.set(r.plugin, u);
  }
  return [...m.values()].sort((a, b) => b.r - a.r || b.w - a.w);
}

/** 接上的那份记一次来源 (#1387)。 */
export function restored(s: Saved, from: "edge" | "store"): Saved {
  const r = s.restores ?? { edge: 0, store: 0, fresh: 0 };
  s.restores = { ...r, [from]: r[from] + 1 };
  // 从库接时记下边缘缓存为什么没接上 (#1528): 两格都没有, 还是有但读不出
  if (from === "store" && edgeMiss) s.restores[edgeMiss] = (s.restores[edgeMiss] ?? 0) + 1;
  return s;
}

let edgeMiss: "edgeNone" | "edgeBad" | "" = "";

/**
 * 边缘缓存两格轮流写 (#1528 续): 原来每次入口结束覆盖写同一个键, 那一次没落成 (回收中断) 或被逐出, 冷唤醒就整段退回库 (最多 20 分钟)。
 * 现在每次写较旧那格, 读两格取新的: 一格丢了或坏了, 另一格还有上一份。两格都读不到时记下原因 (edgeNone / edgeBad), 由 restored 计进 restores。
 */
export function edgePair(e: MeterEdge): MeterEdge {
  let next = 0;
  const slot = (url: string, i: number) => (i ? `${url}~b` : url);
  const one = (url: string) => e.get(url).then((s) => ({ s, bad: false }), () => ({ s: null, bad: true }));
  return {
    async get(url) {
      const [a, b] = await Promise.all([one(slot(url, 0)), one(slot(url, 1))]);
      const pick = newer([a.s, b.s].filter((x): x is Saved => !!x));
      edgeMiss = pick ? "" : a.bad || b.bad ? "edgeBad" : "edgeNone";
      next = pick && pick === a.s ? 1 : 0;
      return pick;
    },
    put(url, s) {
      const i = next;
      next ^= 1;
      return e.put(slot(url, i), s);
    },
  };
}

/** 丢段并进去: 跟上一段重叠就接上, 只留最近 GAPS_KEEP 段。 */
export function gapsWith(gaps: CfSqlGap[], g: CfSqlGap): CfSqlGap[] {
  const out = [...gaps];
  const last = out.at(-1);
  if (last && g.from <= last.to) last.to = Math.max(last.to, g.to);
  else out.push(g);
  return out.slice(-GAPS_KEEP);
}

/** 前一天候选里最新的: 先比日子, 再比并入时间。 */
export function newer(xs: Saved[]): Saved | null {
  return xs.sort((a, b) => (a.day === b.day ? stamp(b) - stamp(a) : a.day < b.day ? 1 : -1))[0] ?? null;
}

/** 其他 | 其他 按入口拆 (#1387): byEntry 减去该入口已列出的语句行, 只留正的, 前 OTHER_TOP。 */
export function otherByEntry(byEntry: Record<string, Acc>, rows: SqlMeterRow[]): { entry: string; r: number; w: number }[] {
  const listed = new Map<string, Acc>();
  for (const x of rows) {
    const a = listed.get(x.entry) ?? { n: 0, r: 0, w: 0 };
    a.r += x.r;
    a.w += x.w;
    listed.set(x.entry, a);
  }
  return Object.entries(byEntry)
    .filter(([e]) => e !== OTHER)
    .map(([entry, b]) => ({ entry, r: Math.max(0, b.r - (listed.get(entry)?.r ?? 0)), w: Math.max(0, b.w - (listed.get(entry)?.w ?? 0)) }))
    .filter((x) => x.r > 0 || x.w > 0)
    .sort((a, b) => b.r + b.w - (a.r + a.w))
    .slice(0, OTHER_TOP);
}

export const EDGE_URL = "https://sql-meter.aioa.internal/day";

function edge(): Cache | null {
  // 单元测试 (node) 里没有 caches
  return typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default;
}

// 小时桶早于上一整点的不再变 (#2030): 每个入口写边缘时只带最近两小时, 早的另存一格, 变了 (整点或迟到的区间) 才重写那格
const HOUR_MS = 3_600_000;
const FROZEN_SLOT = "~h";
const hourSig = (h: CfSqlHour) => `${h.at}:${h.wakes}:${h.rowsRead}:${h.rowsWritten}:${h.keepMs ?? 0}:${h.actMs ?? 0}:${Object.keys(h.entries).length}`;

/** 边缘那份拆两格 (#2030): base 每个入口写, 早于上一整点的小时桶 (占整份七成多) 只在变了时写一次。 */
export function edgeFrozen(base: MeterEdge, raw: MeterEdge): MeterEdge {
  let sig = "";
  return {
    async get(url) {
      const s = await base.get(url);
      if (!s?.frozenTo) return s;
      const f = await raw.get(url + FROZEN_SLOT).catch(() => null);
      if (f?.at === s.frozenTo) return { ...s, hours: { ...f.hours, ...s.hours } };
      return { ...s, frozenMiss: true };
    },
    async put(url, s) {
      const cut = Math.floor((s.at ?? Date.now()) / HOUR_MS) * HOUR_MS - HOUR_MS;
      const old: Record<string, CfSqlHour> = {};
      const recent: Record<string, CfSqlHour> = {};
      for (const [k, h] of Object.entries(s.hours ?? {})) (h.at < cut ? old : recent)[k] = h;
      const next = Object.values(old).map(hourSig).join("|");
      if (next !== sig) {
        await raw.put(url + FROZEN_SLOT, { day: s.day, since: s.since, wakes: 0, entries: {}, rows: [], hours: old, at: cut });
        sig = next;
      }
      await base.put(url, { ...s, hours: recent, frozenTo: cut });
    },
  };
}

/** 读回的边缘那份 (#2030): 早的小时桶那格没接上就拿库里那份的同段补上, 去掉只在边缘用的标记。 */
export function unfrozen(s: Saved, store: Saved | null): Saved {
  const { frozenTo, frozenMiss, ...out } = s;
  if (!frozenMiss || frozenTo === undefined) return out;
  const old = Object.fromEntries(Object.entries(store?.hours ?? {}).filter(([, h]) => h.at < frozenTo));
  return { ...out, hours: { ...old, ...out.hours } };
}

export async function edgeGet(url: string): Promise<Saved | null> {
  const res = await edge()?.match(url).catch(() => undefined);
  return res ? ((await res.json()) as Saved) : null;
}

export async function edgePut(url: string, saved: Saved): Promise<void> {
  const res = new Response(JSON.stringify(saved), { headers: { "content-type": "application/json", "cache-control": `max-age=${DAY_MS / 1000}` } });
  await edge()?.put(url, res);
}

/** 长连接帧的入口名: 取帧里的 t, 不整帧解析。 */
export function frameKey(data: string | ArrayBuffer): string {
  if (typeof data !== "string") return "ws binary";
  return `ws ${/"t"\s*:\s*"([\w.-]{1,32})"/.exec(data)?.[1] ?? "?"}`;
}

const STMT_MAX = 160;

/** 语句归一: 合并空白, IN 列表折成一个占位, 截断。 */
export function stmtKey(query: string): string {
  const s = query.replace(/\s+/g, " ").replace(/\(\s*\?(\s*,\s*\?)+\s*\)/g, "(?…)").trim();
  return s.length > STMT_MAX ? `${s.slice(0, STMT_MAX)}…` : s;
}

// 每次入口调用带着自己的调用对象走完它的整条异步链 (#1540, nodejs_als): 并发 await 时读写记到发起它的入口, 不记到最后进来的那个
const calls = new AsyncLocalStorage<{ entry: string }>();
export const meterCall = (): { entry: string } | undefined => calls.getStore();
export const inCall = <T>(call: { entry: string }, fn: () => T): T => calls.run(call, fn);
