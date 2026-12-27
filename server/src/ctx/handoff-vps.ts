import { CTX_TOKEN_PREFIX, HANDOFF_EMPTY, HANDOFF_MAX, HANDOFF_PARTS, PATH_CTX_HANDOFF, handoffBlank, handoffMerge, handoffSize, type CtxGrant, type CtxHandoff, type CtxHandoffPatch, type HandoffPart } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { bearerOf, sha256 } from "../auth";
import { GET } from "../constants";
import type { Core } from "../core";
import { SEP, vpsStore } from "../feed-store";
import { unseal } from "../gh/crypto";
import { json } from "../http";
import type { HubStub } from "./agents-route";

// 交接包存主人 VPS (#23241): Agent 每轮 PUT /ctx/handoff 原来都进主 Hub (DO), 把它撑醒。现在交接包的权威一份存在主人 hxoad 的 pstore,
// Worker 认得出令牌就自己读改写, 不进 Hub。令牌只在 Worker 记 "这把令牌的 hash 属于哪个令牌 id" (实例内存, 60 秒), 是否还有效每次都从 VPS 那份读:
// 那份记着这个 id 现在的令牌 hash, 到期时刻, 吊销或重置 (#811) 时 Hub 当场把它标死。认不出, 那份没有, 标死, 过期, 切面不是只跑 core,
// VPS 连不上, 都照原路进 Hub (Hub 写库那份照旧, 存完再写进 VPS), 所以读不到也不会卡住。

export const NS_HANDOFF = "aioa.handoff";
/** Worker 问 Hub 要直连地址 (值 "1"); Hub 回包头给加密过的地址 (JSON), Worker 记下并剥掉; 外部带来的两个头在 Worker 入口剥掉。 */
export const HEADER_HANDOFF_ASK = "X-Aioa-Handoff-Ask";
export const HEADER_HANDOFF_REACH = "X-Aioa-Handoff-Reach";
const ON = "1";
const PUT = "PUT";
const PSTORE = "/v1/admin/pstore/";
const VPS_MS = 3_000;
const ID_TTL_MS = 60_000;
const REACH_TTL_MS = 10 * 60_000;
const ID_MAX = 512;
/** 交接包走了哪条路 (worker / hub) 与 Hub 上一次写 VPS 的结果, 放回包头便于核对 (不含正文与密钥)。 */
export const HEADER_HANDOFF_VIA = "X-Aioa-Handoff-Via";
export const HEADER_HANDOFF_MIRROR = "X-Aioa-Handoff-Mirror";
const NOTE_MAX = 120;
let lastMirror = "";
const noteOf = (e: unknown) => encodeURIComponent((e instanceof Error ? e.message : String(e)).slice(0, NOTE_MAX)); // 头只收 ASCII

/** VPS 里一个令牌 id 的那份: body 四段, updated 存的时刻; h 现在的令牌 hash, exp 到期, dead 吊销或重置; bare: 存交接包的两个切点此刻只跑 core。 */
export type HandoffDoc = { body: Record<HandoffPart, string>; updated: number; h: string; exp: number; dead?: boolean; bare: boolean };
type IdDoc = { g: string };
type Row = { key: string; value: unknown; rev: number };
type Reach = { base: string; token: string };

const docKey = (gid: string) => `h${SEP}${gid}`;
const idKey = (hash: string) => `a${SEP}${hash}`;
const bodyOf = (h: CtxHandoff): Record<HandoffPart, string> => Object.fromEntries(HANDOFF_PARTS.map((p) => [p, h[p]])) as Record<HandoffPart, string>;
const fromDoc = (d: HandoffDoc): CtxHandoff => ({ ...HANDOFF_EMPTY, ...d.body, updated: d.updated });

/** 合法的补丁 (同 Hub 的 patchArg): 只认四段里的若干段文字; 不合法给 null (交 Hub 回原来的 400)。 */
export function handoffPatchOf(raw: unknown): CtxHandoffPatch | null {
  const b = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const keys = Object.keys(b);
  return keys.length && keys.every((k) => (HANDOFF_PARTS as readonly string[]).includes(k) && typeof b[k] === "string") ? (b as CtxHandoffPatch) : null;
}

// ---- Hub 侧 ----

const handoffPoints = (core: Core, g: CtxGrant) =>
  aop.bare(core, "agent.handoff.save", { grant: g, patch: {}, now: 0 }) && aop.bare(core, "op.workspace.handoff-set.run" as never, { op: "workspace.handoff-set", uid: g.uid, grant: g } as never);

async function docOf(core: Core, gid: string): Promise<HandoffDoc | null> {
  const out = await vpsStore(core, NS_HANDOFF, { op: "get", keys: [docKey(gid)] });
  const v = out.records?.find((r) => r.key === docKey(gid))?.value as HandoffDoc | undefined;
  return v && typeof v.updated === "number" && v.body ? v : null;
}

/** 读交接包: 库里那份与 VPS 那份取新的; VPS 连不上用库里的 (不卡住)。mem 是库里那份。 */
export async function handoffLatest(core: Core, g: CtxGrant, mem: CtxHandoff | null): Promise<CtxHandoff | null> {
  const d = await docOf(core, g.id).catch(() => null);
  if (!d || d.updated <= (mem?.updated ?? 0)) return mem;
  const h = fromDoc(d);
  return handoffBlank(h) ? null : h;
}

/** Hub 存完一份后写进 VPS (尽力而为, 写不进下次 Worker 认不出就照原路进 Hub); hash 给了就记成现在的令牌 (经 Hub 认过的那把)。 */
export async function handoffMirror(core: Core, g: CtxGrant, h: CtxHandoff, hash?: string): Promise<void> {
  try {
    const prev = await docOf(core, g.id);
    const cur = hash ?? prev?.h ?? "";
    // VPS 那份更新 (Worker 刚存过, 而 Hub 读时 VPS 没连上) 就留它的正文, 只换令牌与到期
    const keep = prev && prev.updated > h.updated;
    const doc: HandoffDoc = { body: keep ? prev.body : bodyOf(h), updated: keep ? prev.updated : h.updated, h: cur, exp: g.expires, bare: handoffPoints(core, g) };
    const records: { key: string; value: unknown }[] = [{ key: docKey(g.id), value: doc }];
    if (hash) records.push({ key: idKey(hash), value: { g: g.id } satisfies IdDoc });
    await vpsStore(core, NS_HANDOFF, { op: "put", records });
    lastMirror = "ok";
  } catch (e) {
    lastMirror = `err ${noteOf(e)}`;
    console.warn("交接包写 VPS 失败, Worker 照原路进 Hub:", e instanceof Error ? e.message : String(e));
  }
}

/** 吊销或重置 (#811) 时把 VPS 那份标死: Worker 不再认原来的令牌, 下一次照原路进 Hub。正文留着 (接手的人照读)。 */
export async function handoffRetire(core: Core, gid: string): Promise<void> {
  try {
    const prev = await docOf(core, gid).catch(() => null);
    const doc: HandoffDoc = { body: prev?.body ?? bodyOf(HANDOFF_EMPTY), updated: prev?.updated ?? 0, h: "", exp: 0, dead: true, bare: false };
    await vpsStore(core, NS_HANDOFF, { op: "put", records: [{ key: docKey(gid), value: doc }] });
  } catch (e) {
    console.warn("交接包 VPS 那份标死失败:", e instanceof Error ? e.message : String(e));
  }
}

/** Worker 问了 (头 "1") 就在回包头给直连地址: 只有 hxoa 插件给了地址才给; 地址里的管理令牌是库里那份密文。 */
export async function withHandoffReach(core: Core, req: Request, res: Response): Promise<Response> {
  if (lastMirror) res.headers.set(HEADER_HANDOFF_MIRROR, lastMirror);
  if (req.headers.get(HEADER_HANDOFF_ASK) !== ON) return res;
  const r = await aop.run(core, "store.vps.reach", { uid: core.users.ownerId() }, async () => ({})).catch(() => ({}) as { base?: string; token?: string });
  if (r.base && r.token) res.headers.set(HEADER_HANDOFF_REACH, JSON.stringify({ base: r.base, token: r.token } satisfies Reach));
  return res;
}

// ---- Worker 侧 ----

// 直连地址还存一份边缘缓存 (#2081): 实例内存只在一个 isolate 里, 换了实例第一次存交接包就进主 Hub 再问一次 (改前每小时 19–26 次);
// 边缘缓存同机房的实例共用。存的是 Hub 给的那份 (管理令牌是库里的密文, Worker 用 secret 才解得开), 同样 10 分钟。
const REACH_EDGE = "https://handoff.aioa.internal/reach";
type ReachEdge = Pick<Cache, "match" | "put">;
const edgeOf = (): ReachEdge | null => (typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default);

/** Worker 实例内存: 直连地址 (10 分钟, 另存边缘缓存) 与令牌 hash → 令牌 id (60 秒; hash 与 id 一一对应不会变, 有效与否每次读 VPS 那份)。 */
export class HandoffWorkerCache {
  reach: (Reach & { at: number }) | null = null;
  private readonly ids = new Map<string, { g: string; at: number }>();
  constructor(private readonly edge: () => ReachEdge | null = edgeOf) {}
  /** 10 分钟内的直连地址: 先看实例内存, 没有再看边缘缓存 (读不到当没有)。 */
  async reachNow(now: number): Promise<(Reach & { at: number }) | null> {
    if (this.reach && now - this.reach.at <= REACH_TTL_MS) return this.reach;
    const res = await this.edge()?.match(REACH_EDGE).catch(() => undefined);
    const r = res ? ((await res.json().catch(() => null)) as (Reach & { at: number }) | null) : null;
    if (!r?.base || !r.token || typeof r.at !== "number" || now - r.at > REACH_TTL_MS) return null;
    this.reach = r;
    return r;
  }
  id(hash: string, now: number): string | null {
    const x = this.ids.get(hash);
    if (!x || now - x.at > ID_TTL_MS) return null;
    return x.g;
  }
  setId(hash: string, g: string, now: number): void {
    if (this.ids.size >= ID_MAX) this.ids.delete(this.ids.keys().next().value as string);
    this.ids.set(hash, { g, at: now });
  }
  async learn(res: Response, now: number): Promise<void> {
    const raw = res.headers.get(HEADER_HANDOFF_REACH);
    if (!raw) return;
    try {
      const r = JSON.parse(raw) as Reach;
      if (!r.base || !r.token) return;
      this.reach = { base: r.base, token: r.token, at: now };
    } catch {
      return; // 认不出不记
    }
    const body = JSON.stringify(this.reach);
    await this.edge()?.put(REACH_EDGE, new Response(body, { headers: { "content-type": "application/json", "cache-control": `max-age=${REACH_TTL_MS / 1000}` } })).catch(() => undefined);
  }
}

const cache = new HandoffWorkerCache();

type Net = typeof fetch;
type Pstore = (op: "get" | "put", body: unknown) => Promise<{ records?: Row[] } | null>;

function pstoreOf(base: string, token: string, net: Net): Pstore {
  const url = `${base}${PSTORE}${encodeURIComponent(NS_HANDOFF)}`;
  return async (op, body) => {
    const res = await net(op === "get" ? `${url}/get` : url, {
      method: op === "get" ? "POST" : PUT,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(op === "put" ? { ...(body as object), ttl_s: 0 } : body),
      signal: AbortSignal.timeout(VPS_MS),
    });
    if (!res.ok) return null;
    return (await res.json().catch(() => null)) as { records?: Row[] } | null;
  };
}

/** 交 Hub: 顺带问直连地址, 记下后把内部头剥掉再回。 */
async function viaHub(hub: HubStub, req: Request, headers: Headers, body: string | null, c: HandoffWorkerCache, now: number): Promise<Response> {
  const h = new Headers(headers);
  h.set(HEADER_HANDOFF_ASK, ON);
  const res = await hub.fetch(new Request(req.url, { method: req.method, headers: h, ...(body === null ? {} : { body }) }));
  await c.learn(res, now);
  const out = new Response(res.body, res);
  out.headers.delete(HEADER_HANDOFF_REACH);
  out.headers.set(HEADER_HANDOFF_VIA, "hub");
  return out;
}

/** 在 Worker 里答: 认得出且 VPS 那份有效就读改写回; 任何一步不成给 null (交 Hub)。 */
async function direct(req: Request, token: string, body: string | null, reach: Reach, secret: string, c: HandoffWorkerCache, net: Net, now: number): Promise<Response | null> {
  let patch: CtxHandoffPatch | null = null;
  if (req.method === PUT) {
    try {
      patch = handoffPatchOf(JSON.parse(body ?? ""));
    } catch {
      return null;
    }
    if (!patch) return null;
  }
  const call = pstoreOf(reach.base, await unseal(secret, reach.token), net);
  const hash = await sha256(token);
  let gid = c.id(hash, now);
  if (!gid) {
    const got = await call("get", { keys: [idKey(hash)] });
    gid = (got?.records?.find((r) => r.key === idKey(hash))?.value as IdDoc | undefined)?.g ?? null;
    if (!gid) return null;
    c.setId(hash, gid, now);
  }
  const got = await call("get", { keys: [docKey(gid)] });
  const doc = got?.records?.find((r) => r.key === docKey(gid))?.value as HandoffDoc | undefined;
  // 有效: 是这个 id 现在的令牌, 没吊销没重置, 没到期, 存交接包的切点只跑 core
  if (!doc || doc.dead || doc.h !== hash || !(doc.exp > now) || !doc.bare || !doc.body || typeof doc.updated !== "number") return null;
  const cur = fromDoc(doc);
  if (!patch) return json(handoffBlank(cur) ? HANDOFF_EMPTY : cur);
  // 同一毫秒里接连两次存, 也让后存的那份更新 (Hub 读时按 updated 取新的)
  const next = handoffMerge(handoffBlank(cur) ? null : cur, patch, Math.max(now, cur.updated + 1));
  if (handoffSize(next) > HANDOFF_MAX) return null; // 超长交 Hub 回原来的 400
  const put = await call("put", { records: [{ key: docKey(gid), value: { ...doc, body: bodyOf(next), updated: next.updated } satisfies HandoffDoc }] });
  return put ? json(next) : null;
}

/**
 * Worker 侧 GET / PUT /ctx/handoff (#23241): 有直连地址, 令牌 hash 在 VPS 认得出, 那份有效时在 Worker 读改写, 不进主 Hub;
 * 否则照原路进 Hub (顺带问直连地址)。直连失败 (连不上, 超时, 写不进) 也照原路进 Hub, 不丢那次存。
 */
export async function handoffViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, secret: string | undefined, net: Net = fetch, c: HandoffWorkerCache = cache): Promise<Response | null> {
  if (url.pathname !== PATH_CTX_HANDOFF || (req.method !== GET && req.method !== PUT)) return null;
  const token = bearerOf(req);
  if (!token.startsWith(CTX_TOKEN_PREFIX)) return null;
  const now = Date.now();
  const body = req.method === PUT ? await req.text() : null;
  const reach = await c.reachNow(now);
  if (reach && secret) {
    const out = await direct(req, token, body, reach, secret, c, net, now).catch(() => null);
    if (out) return out.headers.set(HEADER_HANDOFF_VIA, "worker"), out;
  }
  return viaHub(hub, req, headers, body, c, now);
}
