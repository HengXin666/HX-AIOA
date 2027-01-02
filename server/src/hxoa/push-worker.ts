import { CTX_RELAY_FALLBACK_HEADER, HXOA_PUSH_EVENT_HEADER, HXOA_PUSH_EVERY_S, HXOA_PUSH_OFFLINE_MS, HXOA_PUSH_SIG_HEADER, PATH_HXOA_PUSH, parseHxoaPushBody, type HxoaHeartbeat, type HxoaPushBody, type HxoaPushMsg } from "@hx-aioa/protocol";
import { safeEqual } from "../auth";
import { seal, unseal } from "../gh/crypto";
import { POST } from "../constants";
import type { HubStub } from "../ctx/agents-route";
import { HEADER_UPGRADE } from "../ctx/constants";
import { json } from "../http";
import { PUSH_CONN_HEADER } from "../sql-meter-day";
import { compilePath } from "../route-table";
import { HEADER_HXOA_NEXT, PUSH_SKEW_MS, TOKEN_SEEN_KEEP } from "./push-live";
import { beatSig, pushSign } from "./push";

// hxoad 推送移出主 DO (#1806): Worker 实例内记着这台就自己验签, 只把会改变可见内容的交 Hub; 没记着照原路一拍进 Hub, Hub 回包头交密钥, Worker 记下并剥掉
const ON = "1";
const RE = compilePath(PATH_HXOA_PUSH);
const MAX_BODY = 256_000;
// 两条心跳的 at 差不到两拍 (hxoad 每 60 秒检查一次): 中间没有落到别的 Worker 实例的心跳, 本实例记的指纹就是 Hub 现在的
const BEAT_CHAIN_MS = HXOA_PUSH_EVERY_S * 1500;
// 只动在线点的令牌事件: 并进下一次心跳的 online_tokens, 不当拍进 Hub (主人认可在线点最多晚约 60 秒)
const ONLINE_ONLY = new Set(["connected", "offline", "bye"]);
// 只有在线点变了的心跳缓一拍 (#1812): 回 429, hxoad 对没收下的心跳清空本地指纹, 下一拍一定重推当时的完整心跳
const HOLD_STATUS = 429;
const HEADER_RETRY_AFTER = "Retry-After";
// 进 Hub 的原因与连接 (#23241): 计量入口按 "回落 <原因> · <连接>" 拆, 看是哪台 hxoad 因为什么撑醒主 Hub
const CONN_LABEL_MAX = 8;
/** Worker 不能替 Hub 答的原因; 计量入口名的一段, 取值有界。 */
export type PushWhy = "push_miss" | "push_sig" | "push_body" | "push_unchained" | "push_step" | "push_lane" | "push_ws" | "push_nokeep" | "push_stale" | "push_event" | "push_dispatch";

// base: 去掉在线点的指纹, 和 sig 一起比出 "只有在线点变了"; held: 本实例看到的上一拍是缓过的, 这一拍不再缓
type Known = { secret: string; sig?: string; base?: string; wsSig?: string; laneSig?: string; held?: boolean; beatAt?: number; keepaliveS?: number; hubAt: number; seen: Set<string> };

// 密钥与上一拍指纹另存边缘缓存 (#23241 跨实例 miss): 实例内存只在一个 isolate, 换实例第一条就进主 Hub 再要一次密钥 (push_miss), 上一拍也接不上 (push_unchained);
// 同机房的实例共用边缘这份。密钥用 Worker 的 secret 封存再放, 10 分钟过期; 读不到或解不开当没有, 照原路进 Hub
const EDGE_BASE = "https://hxoa-push.aioa.internal/";
const EDGE_TTL_S = 600;
type PushEdge = Pick<Cache, "match" | "put" | "delete">;
const edgeOf = (): PushEdge | null => (typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default);
type EdgeRow = Omit<Known, "secret" | "seen"> & { sealed: string };

export class PushWorkerCache {
  private readonly m = new Map<string, Known>();
  constructor(
    private readonly max = 256,
    private readonly edge: () => PushEdge | null = edgeOf,
  ) {}
  /** 实例内存没有时从边缘取 (key 是 Worker 的 secret, 没有就不碰边缘)。 */
  async load(conn: string, key: string | undefined, now: number): Promise<Known | undefined> {
    const hit = this.m.get(conn);
    if (hit || !key) return hit;
    const res = await this.edge()?.match(EDGE_BASE + encodeURIComponent(conn)).catch(() => undefined);
    const row = res ? ((await res.json().catch(() => null)) as EdgeRow | null) : null;
    if (!row?.sealed || typeof row.hubAt !== "number" || now - row.hubAt > EDGE_TTL_S * 1000) return undefined;
    const secret = await unseal(key, row.sealed).catch(() => null);
    if (!secret) return undefined;
    const { sealed: _, ...rest } = row;
    const k: Known = { ...rest, secret, seen: new Set() };
    this.set(conn, k);
    return k;
  }
  /** 记着的这份写回边缘 (吞掉或缓过一拍后, 以及 Hub 交了密钥后)。 */
  async save(conn: string, k: Known, key: string | undefined): Promise<void> {
    const edge = key ? this.edge() : null;
    if (!edge || !key) return;
    const { secret, seen: _, ...rest } = k;
    const row: EdgeRow = { ...rest, sealed: await seal(key, secret) };
    await edge.put(EDGE_BASE + encodeURIComponent(conn), new Response(JSON.stringify(row), { headers: { "content-type": "application/json", "cache-control": `max-age=${EDGE_TTL_S}` } })).catch(() => undefined);
  }
  async forget(conn: string, key: string | undefined): Promise<void> {
    this.m.delete(conn);
    if (key) await this.edge()?.delete(EDGE_BASE + encodeURIComponent(conn)).catch(() => undefined);
  }
  get(conn: string): Known | undefined {
    return this.m.get(conn);
  }
  set(conn: string, k: Known): void {
    this.m.delete(conn);
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string);
    this.m.set(conn, k);
  }
  drop(conn: string): void {
    this.m.delete(conn);
  }
}
const known = new PushWorkerCache();

const secretOf = (raw: string | null): string | null => {
  try {
    const v = raw ? (JSON.parse(raw) as { s?: unknown }) : null;
    return typeof v?.s === "string" && v.s ? v.s : null;
  } catch {
    return null;
  }
};

const parse = (raw: Uint8Array): HxoaPushBody | null => {
  try {
    const b = parseHxoaPushBody(JSON.parse(new TextDecoder().decode(raw)));
    return typeof b === "string" ? null : b;
  } catch {
    return null;
  }
};

const baseSig = (msg: HxoaHeartbeat): string => beatSig({ ...msg, workspaces: msg.workspaces.map((w) => ({ ...w, online: [] })) });
// 可见内容变了的哪一类 (#23241 方案 C 定账): 工作区名单 (不含在线点), 代理的生命周期 (有哪些, 状态), 剩下的只是步骤进度
const wsSig = (msg: HxoaHeartbeat): string => beatSig({ ...msg, lanes: [], workspaces: msg.workspaces.map((w) => ({ ...w, online: [] })) });
const laneSig = (msg: HxoaHeartbeat): string => beatSig({ ...msg, workspaces: [], lanes: msg.lanes.map(({ step: _s, stepTitle: _t, ckpt: _c, ...l }) => l) });
const beatMark = (msg: HxoaHeartbeat) => ({ sig: beatSig(msg), base: baseSig(msg), wsSig: wsSig(msg), laneSig: laneSig(msg), beatAt: msg.at, ...(msg.keepaliveS !== undefined ? { keepaliveS: msg.keepaliveS } : {}) });
const changedWhy = (k: Known, msg: HxoaHeartbeat): PushWhy => (k.wsSig !== wsSig(msg) ? "push_ws" : k.laneSig !== laneSig(msg) ? "push_lane" : "push_step");

// Hub 3 分钟内收过这台: 心跳还在往 Hub 走, 只动在线点的令牌事件能并进下一次心跳 (令牌事件本来就不刷新判在线的时刻, 吞掉不影响在线)
const hubFresh = (k: Known, now: number) => now - k.hubAt <= HXOA_PUSH_OFFLINE_MS;
// 吞心跳还要离判离线远: 带保活的 hxoad 判离线要保活 + 3 分钟, Worker 至少每 3 分钟放一条进 Hub; 不带保活的 (登记早于 #1426 或旧版) 只宽限 3 分钟, 心跳一条不吞
const fresh = (k: Known, now: number) => k.keepaliveS !== undefined && hubFresh(k, now);
// 缓一拍要 Hub 近期收过这台, 缓过的下一拍一定放行: 带保活的同吞心跳 (3 分钟内); 不带保活的判离线只宽限 3 分钟, 要不到两拍前收过, Hub 两次收到之间不超过约 150 秒
const holdFresh = (k: Known, now: number) => now - k.hubAt <= (k.keepaliveS !== undefined ? HXOA_PUSH_OFFLINE_MS : BEAT_CHAIN_MS);

/**
 * Worker 能不能替 Hub 答: true 吞掉回 200, "hold" 缓一拍回 429, "replay" 回重放, false 照原路进 Hub。和 Hub 的 handleHxoaPush 判 "没变" 是同一个指纹, 同一套重放。
 * 只有在线点变了且上一拍没缓过才缓: 下一拍落回本实例就放进 Hub, 落到别的实例时那边没看到上一拍 (差满两拍), 也照原路进, 在线点最多晚一拍。
 */
function absorb(k: Known, msg: HxoaPushMsg, now: number): true | "hold" | "replay" | PushWhy {
  // 派活上报 (#2622) 要写盘面, 一律进 Hub (它自己按 at 判新旧, 不挡离服务端时间远的)
  if (msg.type === "dispatch") return "push_dispatch";
  if (Math.abs(now - msg.at) > PUSH_SKEW_MS) return "replay";
  if (msg.type === "heartbeat") {
    if (k.beatAt !== undefined && msg.at <= k.beatAt) return "replay";
    const chained = k.sig !== undefined && k.beatAt !== undefined && msg.at - k.beatAt < BEAT_CHAIN_MS;
    if (!chained) return "push_unchained";
    const same = k.sig === beatSig(msg);
    const r: true | "hold" | PushWhy = same ? (fresh(k, now) ? true : k.keepaliveS === undefined ? "push_nokeep" : "push_stale") : k.held !== true && holdFresh(k, now) && k.base === baseSig(msg) ? "hold" : changedWhy(k, msg);
    if (r === true || r === "hold") Object.assign(k, { beatAt: msg.at, held: r === "hold" });
    return r;
  }
  const key = `${msg.at}|${msg.event}|${msg.token.id}`;
  if (k.seen.has(key)) return "replay";
  if (!hubFresh(k, now)) return "push_stale";
  if (!ONLINE_ONLY.has(msg.event)) return "push_event";
  k.seen.add(key);
  if (k.seen.size > TOKEN_SEEN_KEEP) k.seen.delete(k.seen.values().next().value as string);
  return true;
}

/**
 * 一个推送体 (单条或合批, #1994) 能不能整个在 Worker 答: 按顺序逐条 absorb; 有一条要进 Hub 就整体照原路 (false, Hub 按顺序全处理, 已吞的重处理幂等),
 * 否则有缓一拍的回 "hold", 全是重放回 "replay", 其余 true。
 */
function absorbAll(k: Known, msgs: HxoaPushMsg[], now: number): true | "hold" | "replay" | PushWhy {
  const rs = msgs.map((m) => absorb(k, m, now));
  const why = rs.find((r): r is PushWhy => typeof r === "string" && r.startsWith("push_"));
  if (why) return why;
  if (rs.includes("hold")) return "hold";
  return rs.every((r) => r === "replay") ? "replay" : true;
}

const hold = (): Response => {
  const res = json({ ok: false, deferred: "online" }, HOLD_STATUS);
  res.headers.set(HEADER_RETRY_AFTER, String(HXOA_PUSH_EVERY_S));
  return res;
};

/**
 * Worker 侧 POST /api/v1/hxoa/{id}/push (#1806, 切点 ingest.adapt 来源 hxoa 前面的传输层): 记着这台时自己验签 (pushSign), 解析, 挡重放,
 * 心跳可见指纹没变且 Hub 新鲜, connected / offline / bye 只动在线点的, 直接回 200 不进主 DO; 心跳只有在线点变了缓一拍回 429 (#1812); 验签不过, 格式不对, 指纹变了, 名单变了, 不新鲜照原路进 Hub。
 * 合批体 (#1994) 验签一次逐条判, 有一条要进就整批原样进 Hub 一次; Worker 不攒不挂请求, 合批在 hxoad 发送端。
 */
export async function hxoaPushViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, cache: PushWorkerCache = known, now = Date.now(), key?: string): Promise<Response | null> {
  const m = req.method === POST && !req.headers.has(HEADER_UPGRADE) ? RE.exec(url.pathname) : null;
  if (!m) return null;
  const conn = decodeURIComponent(m[1] ?? "");
  const raw = new Uint8Array(await req.arrayBuffer());
  const body = raw.byteLength <= MAX_BODY ? parse(raw) : null;
  const k = await cache.load(conn, key, now);
  let why: PushWhy = !k ? "push_miss" : "push_body";
  if (k && body && req.headers.get(HXOA_PUSH_EVENT_HEADER) === body.type) {
    const sig = (req.headers.get(HXOA_PUSH_SIG_HEADER) ?? "").trim().toLowerCase();
    if (sig && safeEqual(sig, await pushSign(k.secret, raw))) {
      const r = absorbAll(k, body.msgs, now);
      if (r === "replay") return json({ ok: true, ignored: "replay" });
      if (r === "hold") return await cache.save(conn, k, key), hold();
      if (r === true) return await cache.save(conn, k, key), json({ ok: true });
      why = r;
    } else {
      await cache.forget(conn, key);
      why = "push_sig";
    }
  }
  const ask = new Headers(headers);
  ask.set(HEADER_HXOA_NEXT, ON);
  ask.set(CTX_RELAY_FALLBACK_HEADER, why);
  ask.set(PUSH_CONN_HEADER, conn.replace(/[^\w-]/g, "").slice(0, CONN_LABEL_MAX));
  const res = await hub.fetch(new Request(url, { method: POST, headers: ask, body: raw }));
  const secret = res.ok ? secretOf(res.headers.get(HEADER_HXOA_NEXT)) : null;
  if (!secret) await cache.forget(conn, key);
  else {
    const prev = cache.get(conn);
    const msg = body?.msgs.filter((m): m is HxoaHeartbeat => m.type === "heartbeat").at(-1);
    const beat = msg ? beatMark(msg) : prev && prev.secret === secret ? { sig: prev.sig, base: prev.base, wsSig: prev.wsSig, laneSig: prev.laneSig, held: prev.held, beatAt: prev.beatAt, keepaliveS: prev.keepaliveS } : {};
    const next = { secret, hubAt: now, seen: prev?.seen ?? new Set(), ...beat } as Known;
    cache.set(conn, next);
    await cache.save(conn, next, key);
  }
  if (!res.headers.has(HEADER_HXOA_NEXT)) return res;
  const out = new Response(res.body, res);
  out.headers.delete(HEADER_HXOA_NEXT);
  return out;
}
