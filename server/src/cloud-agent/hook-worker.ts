import { CLOUD_AGENT_HOOK_EVENT, CLOUD_AGENT_HOOK_VPS_HEADER, CLOUD_AGENT_RUN_STARTED, HXOAD_WATCH_NUDGE_MS, HXOAD_WATCH_NUDGE_PATH, PATH_CLOUD_AGENT_HOOK, type CloudAgentHookVps } from "@hx-aioa/protocol";
import { POST } from "../constants";
import type { HubStub } from "../ctx/agents-route";
import { HEADER_UPGRADE } from "../ctx/constants";
import { json } from "../http";
import { compilePath } from "../route-table";
import { gwFetchAll, type GwFetch, type GwHit } from "./gw-prefetch";

// hxoad 已在盯的回合, 网关首条之后的非 final 回调在 Worker 转给盯它的 hxoad (#1882): 同一条变化 hxoad 取到会带原文回调主 Hub 一次, 网关这次就不进主 DO;
// Worker 实例内存记 (网关, replyTo) → hxoad 地址与时限, 只从 Hub 回包头学 (首条回调开张交接后起); 没记着, 换了实例, 其余种类, hxoad 不通都照原路进 Hub
const ON = "1";
const RE = compilePath(PATH_CLOUD_AGENT_HOOK);
const MAX_BODY = 256_000;
// 转给 hxoad 的只有网关验签要的头, 原样
const PASS = ["Content-Type", "X-Webhook-Id", "X-Webhook-Timestamp", "X-Webhook-Signature", "X-Webhook-Delivery"];
const UA = "hx-aioa-worker";

type Known = CloudAgentHookVps;
// 回调先取会话 (#23241): Worker 问 Hub 要这次回调所在会话的取会话地址 (请求头 "1", 回包头给 JSON), 记在实例内存;
// 同会话下一次网关完成回调由 Worker 先取, 正文包成 {raw, hits} 交 Hub (请求头 "1"), Hub 在作用域里重放, DO 不陪等网关。两个头外部带来的在入口剥掉
export const HEADER_HOOK_FETCH = "X-Aioa-Hook-Fetch";
export const HEADER_HOOK_HITS = "X-Aioa-Hook-Hits";
// Worker 先取只等这么久; 没取到 (超时, 连不上, 非 2xx) 不交, Hub 照原路自己取
export const HOOK_FETCH_MS = 5_000;
// 会话地址记多久 (令牌轮换后旧的取不到, 不交, 照原路)
const FETCH_TTL_MS = 3_600_000;
export type HookFetch = { accountId: string; projectId: string; f: GwFetch };
// 安静会话 (#2145): Hub 判出不是桥接会话时回包头给 (会话, 时限), Worker 记在实例内存, 时限内同会话的 run.started 当场回 200 不进主 DO; 外部带来的同名头在入口剥掉
export const HEADER_HOOK_QUIET = "X-Aioa-Hook-Quiet";
export const HOOK_QUIET_MS = 1_800_000;
export type HookQuiet = { accountId: string; projectId: string; until: number };
type Body = { type?: unknown; replyTo?: unknown; status?: unknown; final?: unknown; via?: unknown; accountId?: unknown; projectId?: unknown };

export class HookVpsCache {
  private readonly m = new Map<string, Known>();
  constructor(private readonly max = 512) {}
  private key = (gw: string, replyTo: string) => `${gw}\n${replyTo}`;
  get(gw: string, replyTo: string): Known | undefined {
    return this.m.get(this.key(gw, replyTo));
  }
  set(gw: string, k: Known): void {
    const key = this.key(gw, k.replyTo);
    this.m.delete(key);
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string);
    this.m.set(key, k);
  }
  drop(gw: string, replyTo: string): void {
    this.m.delete(this.key(gw, replyTo));
  }
}
const known = new HookVpsCache();

// 会话地址也存同机房边缘 (#23241 首条不陪等): 实例内存只在同一 isolate 有用, 网关的运行事件与首条常落到不同实例, 首条就没记着地址, 主 Hub 陪等取会话;
// 边缘一层让同机房任一实例都先取。键在内部主机名下, 只本 zone 的 Worker 读得到 (同 cf-cache.ts, #2105 推送密钥的做法)
const FETCH_EDGE = "https://hook-fetch.aioa.internal/";
type EdgeCache = Pick<Cache, "match" | "put" | "delete">;
const edgeOf = (): EdgeCache | null => (typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default);

/** (网关, 会话) → 取会话地址: 实例内存 (按插入序丢最老的) + 同机房边缘一层。 */
export class HookFetchCache {
  private readonly m = new Map<string, { f: GwFetch; at: number }>();
  constructor(
    private readonly max = 512,
    private readonly edge: () => EdgeCache | null = edgeOf,
  ) {}
  private key = (gw: string, acc: string, proj: string) => `${gw}\n${acc}\n${proj}`;
  private url = (gw: string, acc: string, proj: string) => FETCH_EDGE + [gw, acc, proj].map(encodeURIComponent).join("/");
  get(gw: string, acc: string, proj: string, now: number): GwFetch | undefined {
    const x = this.m.get(this.key(gw, acc, proj));
    return x && now - x.at < FETCH_TTL_MS ? x.f : undefined;
  }
  /** 内存没有再看边缘; 边缘命中回填内存。 */
  async find(gw: string, acc: string, proj: string, now: number): Promise<GwFetch | undefined> {
    const hit = this.get(gw, acc, proj, now);
    if (hit) return hit;
    const res = await this.edge()?.match(this.url(gw, acc, proj)).catch(() => undefined);
    const v = res ? ((await res.json().catch(() => null)) as { f?: GwFetch; at?: number } | null) : null;
    if (!v?.f || typeof v.at !== "number" || now - v.at >= FETCH_TTL_MS || typeof v.f.url !== "string" || typeof v.f.token !== "string") return undefined;
    this.remember(gw, acc, proj, v.f, v.at);
    return v.f;
  }
  private remember(gw: string, acc: string, proj: string, f: GwFetch, at: number): void {
    const key = this.key(gw, acc, proj);
    this.m.delete(key);
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string);
    this.m.set(key, { f, at });
  }
  set(gw: string, h: HookFetch, now: number): void {
    this.remember(gw, h.accountId, h.projectId, h.f, now);
    const body = JSON.stringify({ f: h.f, at: now });
    void this.edge()
      ?.put(this.url(gw, h.accountId, h.projectId), new Response(body, { headers: { "content-type": "application/json", "cache-control": `max-age=${FETCH_TTL_MS / 1000}` } }))
      .catch(() => undefined);
  }
  drop(gw: string, acc: string, proj: string): void {
    this.m.delete(this.key(gw, acc, proj));
    void this.edge()?.delete(this.url(gw, acc, proj)).catch(() => undefined);
  }
}
const fetches = new HookFetchCache();

/** (网关, 会话) → 安静到几时, 实例内存, 按插入序丢最老的。 */
export class HookQuietCache {
  private readonly m = new Map<string, number>();
  constructor(private readonly max = 512) {}
  private key = (gw: string, acc: string, proj: string) => `${gw}\n${acc}\n${proj}`;
  quiet(gw: string, acc: string, proj: string, now: number): boolean {
    return (this.m.get(this.key(gw, acc, proj)) ?? 0) > now;
  }
  set(gw: string, q: HookQuiet): void {
    const key = this.key(gw, q.accountId, q.projectId);
    this.m.delete(key);
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string);
    this.m.set(key, q.until);
  }
}
const quiets = new HookQuietCache();

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const parse = (raw: Uint8Array): Body | null => {
  try {
    const v = JSON.parse(new TextDecoder().decode(raw)) as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Body) : null;
  } catch {
    return null;
  }
};
const hintOf = (raw: string | null): Known | null => {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Known>) : null;
    return v && typeof v.replyTo === "string" && typeof v.watch === "string" && typeof v.base === "string" && /^https?:\/\//.test(v.base) && typeof v.until === "number" ? (v as Known) : null;
  } catch {
    return null;
  }
};

const fetchHintOf = (raw: string | null): HookFetch | null => {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<HookFetch>) : null;
    const f = v?.f;
    return v && typeof v.accountId === "string" && typeof v.projectId === "string" && f && typeof f.url === "string" && /^https?:\/\//.test(f.url) && typeof f.token === "string" && typeof f.ms === "number" ? (v as HookFetch) : null;
  } catch {
    return null;
  }
};

const quietHintOf = (raw: string | null): HookQuiet | null => {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<HookQuiet>) : null;
    return v && typeof v.accountId === "string" && !!v.accountId && typeof v.projectId === "string" && !!v.projectId && typeof v.until === "number" ? (v as HookQuiet) : null;
  } catch {
    return null;
  }
};

/** 网关自己的回调带着会话: Hub 能给取会话地址; hxoad 的回调自带原文, 不要。 */
const scoped = (b: Body | null): b is Body => !!b && str(b.via) !== "hxoad" && !!str(b.accountId) && !!str(b.projectId);

/** Worker 先取这次回调所在会话: 只先取完成回调 (首条, 后续, 定稿, 出错都要取会话; 运行事件不取), 记着地址才取, 取到 2xx 才交, 别的不交让 Hub 自己取; need 是要 Hub 给地址。 */
async function prefetch(cache: HookFetchCache, gw: string, b: Body | null, net: typeof fetch, now: number): Promise<{ need: boolean; hits: GwHit[] }> {
  if (!scoped(b)) return { need: false, hits: [] };
  const f = await cache.find(gw, str(b.accountId), str(b.projectId), now);
  if (!f) return { need: true, hits: [] };
  if (str(b.type) !== CLOUD_AGENT_HOOK_EVENT) return { need: false, hits: [] };
  const { hits } = await gwFetchAll([f], net);
  const ok = hits.filter((h) => h.status !== undefined && h.status >= 200 && h.status < 300);
  if (!ok.length) cache.drop(gw, str(b.accountId), str(b.projectId));
  return { need: !ok.length, hits: ok };
}

/** 能转 hxoad 的种类: 网关自己的回复完成回调, 成功, 明确 final=false (逐条回调的网关), 不是 hxoad 的回调。首条, final, 出错, 运行事件都不算。 */
export const nudgeable = (b: Body | null): boolean => !!b && str(b.type) === CLOUD_AGENT_HOOK_EVENT && (str(b.status) || "done") === "done" && b.final === false && str(b.via) !== "hxoad";

/** 转给 hxoad 叫醒: 时限内回 2xx 才算接了。 */
async function nudge(net: typeof fetch, k: Known, gw: string, headers: Headers, raw: Uint8Array): Promise<boolean> {
  const h = new Headers({ "User-Agent": UA });
  for (const n of PASS) {
    const v = headers.get(n);
    if (v !== null) h.set(n, v);
  }
  const q = new URLSearchParams({ gw, watch: k.watch });
  try {
    const res = await net(`${k.base}${HXOAD_WATCH_NUDGE_PATH}?${q}`, { method: POST, headers: h, body: raw, signal: AbortSignal.timeout(HXOAD_WATCH_NUDGE_MS) });
    await res.body?.cancel().catch(() => undefined);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Worker 侧 POST /api/v1/cloud-agent/hook/{id} (#1882, 切点 cloud-agent.bridge.watch 交接之后的传输层): 记着这一回合在哪台 hxoad 盯且没过时限, 回调是首条之后的非 final 完成回调,
 * 原样转 hxoad /v1/aioa/watch/nudge, 2 秒内 2xx 就回网关 200 不进主 DO; Hub 说过安静的会话 (#2145), 时限内的 run.started 当场回 200; 其余照原路进 Hub, 并从回包头学 (或忘掉) 这一回合在哪盯, 回给网关前剥掉那个头。
 */
export async function hookViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, cache: HookVpsCache = known, net: typeof fetch = fetch, now = Date.now(), fc: HookFetchCache = fetches, qc: HookQuietCache = quiets): Promise<Response | null> {
  const m = req.method === POST && !req.headers.has(HEADER_UPGRADE) ? RE.exec(url.pathname) : null;
  if (!m) return null;
  const gw = decodeURIComponent(m[1] ?? "");
  const raw = new Uint8Array(await req.arrayBuffer());
  const body = raw.byteLength <= MAX_BODY ? parse(raw) : null;
  if (scoped(body) && str(body.type) === CLOUD_AGENT_RUN_STARTED && qc.quiet(gw, str(body.accountId), str(body.projectId), now)) return json({ ok: true });
  const replyTo = str(body?.replyTo);
  const k = replyTo ? cache.get(gw, replyTo) : undefined;
  if (k && k.until > now && nudgeable(body)) {
    if (await nudge(net, k, gw, headers, raw)) return json({ ok: true });
    cache.drop(gw, replyTo);
  }
  const ask = new Headers(headers);
  ask.set(CLOUD_AGENT_HOOK_VPS_HEADER, ON);
  const pre = await prefetch(fc, gw, body, net, now);
  if (pre.need) ask.set(HEADER_HOOK_FETCH, ON);
  if (pre.hits.length) ask.set(HEADER_HOOK_HITS, ON);
  const send = pre.hits.length ? JSON.stringify({ raw: new TextDecoder().decode(raw), hits: pre.hits }) : raw;
  const res = await hub.fetch(new Request(url, { method: POST, headers: ask, body: send }));
  const hint = res.ok ? hintOf(res.headers.get(CLOUD_AGENT_HOOK_VPS_HEADER)) : null;
  if (replyTo && str(body?.via) !== "hxoad") {
    if (hint && hint.replyTo === replyTo) cache.set(gw, hint);
    else cache.drop(gw, replyTo);
  }
  const fh = res.ok ? fetchHintOf(res.headers.get(HEADER_HOOK_FETCH)) : null;
  if (fh) fc.set(gw, fh, now);
  const qh = res.ok ? quietHintOf(res.headers.get(HEADER_HOOK_QUIET)) : null;
  if (qh) qc.set(gw, qh);
  const inner = [CLOUD_AGENT_HOOK_VPS_HEADER, HEADER_HOOK_FETCH, HEADER_HOOK_QUIET];
  if (!inner.some((h) => res.headers.has(h))) return res;
  const out = new Response(res.body, res);
  for (const h of inner) out.headers.delete(h);
  return out;
}
