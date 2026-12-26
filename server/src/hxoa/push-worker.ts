import { HXOA_PUSH_EVENT_HEADER, HXOA_PUSH_EVERY_S, HXOA_PUSH_OFFLINE_MS, HXOA_PUSH_SIG_HEADER, PATH_HXOA_PUSH, parseHxoaPush, type HxoaPushMsg } from "@hx-aioa/protocol";
import { safeEqual } from "../auth";
import { POST } from "../constants";
import type { HubStub } from "../ctx/agents-route";
import { HEADER_UPGRADE } from "../ctx/constants";
import { json } from "../http";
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

type Known = { secret: string; sig?: string; beatAt?: number; keepaliveS?: number; hubAt: number; seen: Set<string> };

export class PushWorkerCache {
  private readonly m = new Map<string, Known>();
  constructor(private readonly max = 256) {}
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

const parse = (raw: Uint8Array): HxoaPushMsg | null => {
  try {
    const m = parseHxoaPush(JSON.parse(new TextDecoder().decode(raw)));
    return typeof m === "string" ? null : m;
  } catch {
    return null;
  }
};

// Hub 3 分钟内收过这台: 心跳还在往 Hub 走, 只动在线点的令牌事件能并进下一次心跳 (令牌事件本来就不刷新判在线的时刻, 吞掉不影响在线)
const hubFresh = (k: Known, now: number) => now - k.hubAt <= HXOA_PUSH_OFFLINE_MS;
// 吞心跳还要离判离线远: 带保活的 hxoad 判离线要保活 + 3 分钟, Worker 至少每 3 分钟放一条进 Hub; 不带保活的 (登记早于 #1426 或旧版) 只宽限 3 分钟, 心跳一条不吞
const fresh = (k: Known, now: number) => k.keepaliveS !== undefined && hubFresh(k, now);

/** Worker 能不能替 Hub 答: true 吞掉回 200, "replay" 回重放, false 照原路进 Hub。和 Hub 的 handleHxoaPush 判 "没变" 是同一个指纹, 同一套重放。 */
function absorb(k: Known, msg: HxoaPushMsg, now: number): boolean | "replay" {
  if (Math.abs(now - msg.at) > PUSH_SKEW_MS) return "replay";
  if (msg.type === "heartbeat") {
    if (k.beatAt !== undefined && msg.at <= k.beatAt) return "replay";
    const ok = fresh(k, now) && k.sig !== undefined && k.sig === beatSig(msg) && k.beatAt !== undefined && msg.at - k.beatAt < BEAT_CHAIN_MS;
    if (ok) k.beatAt = msg.at;
    return ok;
  }
  const key = `${msg.at}|${msg.event}|${msg.token.id}`;
  if (k.seen.has(key)) return "replay";
  if (!hubFresh(k, now) || !ONLINE_ONLY.has(msg.event)) return false;
  k.seen.add(key);
  if (k.seen.size > TOKEN_SEEN_KEEP) k.seen.delete(k.seen.values().next().value as string);
  return true;
}

/**
 * Worker 侧 POST /api/v1/hxoa/{id}/push (#1806, 切点 ingest.adapt 来源 hxoa 前面的传输层): 记着这台时自己验签 (pushSign), 解析, 挡重放,
 * 心跳可见指纹没变且 Hub 新鲜, connected / offline / bye 只动在线点的, 直接回 200 不进主 DO; 验签不过, 格式不对, 指纹变了, 名单变了, 不新鲜照原路进 Hub。
 */
export async function hxoaPushViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, cache: PushWorkerCache = known, now = Date.now()): Promise<Response | null> {
  const m = req.method === POST && !req.headers.has(HEADER_UPGRADE) ? RE.exec(url.pathname) : null;
  if (!m) return null;
  const conn = decodeURIComponent(m[1] ?? "");
  const raw = new Uint8Array(await req.arrayBuffer());
  const msg = raw.byteLength <= MAX_BODY ? parse(raw) : null;
  const k = cache.get(conn);
  if (k && msg && req.headers.get(HXOA_PUSH_EVENT_HEADER) === msg.type) {
    const sig = (req.headers.get(HXOA_PUSH_SIG_HEADER) ?? "").trim().toLowerCase();
    if (sig && safeEqual(sig, await pushSign(k.secret, raw))) {
      const r = absorb(k, msg, now);
      if (r === "replay") return json({ ok: true, ignored: "replay" });
      if (r) return json({ ok: true });
    } else cache.drop(conn);
  }
  const ask = new Headers(headers);
  ask.set(HEADER_HXOA_NEXT, ON);
  const res = await hub.fetch(new Request(url, { method: POST, headers: ask, body: raw }));
  const secret = res.ok ? secretOf(res.headers.get(HEADER_HXOA_NEXT)) : null;
  if (!secret) cache.drop(conn);
  else {
    const prev = cache.get(conn);
    const beat = msg?.type === "heartbeat" ? { sig: beatSig(msg), beatAt: msg.at, ...(msg.keepaliveS !== undefined ? { keepaliveS: msg.keepaliveS } : {}) } : prev && prev.secret === secret ? { sig: prev.sig, beatAt: prev.beatAt, keepaliveS: prev.keepaliveS } : {};
    cache.set(conn, { secret, hubAt: now, seen: prev?.seen ?? new Set(), ...beat } as Known);
  }
  if (!res.headers.has(HEADER_HXOA_NEXT)) return res;
  const out = new Response(res.body, res);
  out.headers.delete(HEADER_HXOA_NEXT);
  return out;
}
