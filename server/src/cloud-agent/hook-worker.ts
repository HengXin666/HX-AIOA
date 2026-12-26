import { CLOUD_AGENT_HOOK_EVENT, CLOUD_AGENT_HOOK_VPS_HEADER, HXOAD_WATCH_NUDGE_MS, HXOAD_WATCH_NUDGE_PATH, PATH_CLOUD_AGENT_HOOK, type CloudAgentHookVps } from "@hx-aioa/protocol";
import { POST } from "../constants";
import type { HubStub } from "../ctx/agents-route";
import { HEADER_UPGRADE } from "../ctx/constants";
import { json } from "../http";
import { compilePath } from "../route-table";

// hxoad 已在盯的回合, 网关首条之后的非 final 回调在 Worker 转给盯它的 hxoad (#1882): 同一条变化 hxoad 取到会带原文回调主 Hub 一次, 网关这次就不进主 DO;
// Worker 实例内存记 (网关, replyTo) → hxoad 地址与时限, 只从 Hub 回包头学 (首条回调开张交接后起); 没记着, 换了实例, 其余种类, hxoad 不通都照原路进 Hub
const ON = "1";
const RE = compilePath(PATH_CLOUD_AGENT_HOOK);
const MAX_BODY = 256_000;
// 转给 hxoad 的只有网关验签要的头, 原样
const PASS = ["Content-Type", "X-Webhook-Id", "X-Webhook-Timestamp", "X-Webhook-Signature", "X-Webhook-Delivery"];
const UA = "hx-aioa-worker";

type Known = CloudAgentHookVps;
type Body = { type?: unknown; replyTo?: unknown; status?: unknown; final?: unknown; via?: unknown };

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
 * 原样转 hxoad /v1/aioa/watch/nudge, 2 秒内 2xx 就回网关 200 不进主 DO; 其余照原路进 Hub, 并从回包头学 (或忘掉) 这一回合在哪盯, 回给网关前剥掉那个头。
 */
export async function hookViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, cache: HookVpsCache = known, net: typeof fetch = fetch, now = Date.now()): Promise<Response | null> {
  const m = req.method === POST && !req.headers.has(HEADER_UPGRADE) ? RE.exec(url.pathname) : null;
  if (!m) return null;
  const gw = decodeURIComponent(m[1] ?? "");
  const raw = new Uint8Array(await req.arrayBuffer());
  const body = raw.byteLength <= MAX_BODY ? parse(raw) : null;
  const replyTo = str(body?.replyTo);
  const k = replyTo ? cache.get(gw, replyTo) : undefined;
  if (k && k.until > now && nudgeable(body)) {
    if (await nudge(net, k, gw, headers, raw)) return json({ ok: true });
    cache.drop(gw, replyTo);
  }
  const ask = new Headers(headers);
  ask.set(CLOUD_AGENT_HOOK_VPS_HEADER, ON);
  const res = await hub.fetch(new Request(url, { method: POST, headers: ask, body: raw }));
  const hint = res.ok ? hintOf(res.headers.get(CLOUD_AGENT_HOOK_VPS_HEADER)) : null;
  if (replyTo && str(body?.via) !== "hxoad") {
    if (hint && hint.replyTo === replyTo) cache.set(gw, hint);
    else cache.drop(gw, replyTo);
  }
  if (!res.headers.has(CLOUD_AGENT_HOOK_VPS_HEADER)) return res;
  const out = new Response(res.body, res);
  out.headers.delete(CLOUD_AGENT_HOOK_VPS_HEADER);
  return out;
}
