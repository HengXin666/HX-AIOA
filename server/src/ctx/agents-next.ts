import type { GwFetch } from "../cloud-agent/gw-prefetch";
import { seal, unseal } from "../gh/crypto";

// 人员池一拍问 Hub (#1611): Hub 回人员池时在这个头里交 "下一次要从网关取什么", Worker 记住, 下次直接代取再一次交回, 不再先问清单
// 只有 Hub 会加, Worker 读完就剥掉, 不给调用方; Worker 用它时在请求头里带上它的 key, Hub 对不上 (接入或令牌变了) 就不用这次代取的结果
export const HEADER_GW_NEXT = "X-Aioa-Gw-Next";
export const HEADER_GW_USED = "X-Aioa-Gw-Used";
// Worker 记多久: 过了照两拍问一次清单; 接入或令牌变了不靠它, 靠 key 对不上
export const GW_NEXT_TTL_MS = 10 * 60_000;
// 每个 Worker 实例最多记多少把令牌的, 超了整个丢掉重来
const GW_NEXT_MAX = 200;

// ws: 每条接入的工作区 (每次都取); quota: 每条接入的整份额度, Worker 在 until (Hub 额度缓存过期的毫秒) 之后且要额度时才取;
// fill: 要额度时顺带代取的单账号额度 (#1808), 每次随读数簿变, 不进 key (变了也不作废这次代取)
export type GwNext = { key: string; ws: GwFetch[]; quota: Array<GwFetch & { until: number }>; fill?: GwFetch[] };

/** 清单的指纹: 地址与令牌都进, 任何一条变了就对不上。 */
export function gwNextKey(ws: GwFetch[], quota: GwFetch[]): string {
  const s = JSON.stringify([ws.map((f) => [f.url, f.token]), quota.map((f) => [f.url, f.token, f.gw ?? ""])]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `${s.length.toString(36)}.${(h >>> 0).toString(36)}`;
}

/** Hub 交回的头: 形状不对当没有。 */
export function parseGwNext(raw: string | null): GwNext | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as GwNext;
    const okF = (f: GwFetch) => !!f && typeof f.url === "string" && typeof f.token === "string" && typeof f.ms === "number";
    if (typeof v?.key !== "string" || !Array.isArray(v.ws) || !Array.isArray(v.quota)) return null;
    if (!v.ws.every(okF) || !v.quota.every((q) => okF(q) && typeof q.until === "number")) return null;
    if (v.fill !== undefined && !(Array.isArray(v.fill) && v.fill.every(okF))) return null;
    return v;
  } catch {
    return null;
  }
}

/** 这一次要代取的: 工作区全取, 要额度时取已过期的整份额度与要补读的单账号额度。 */
export function gwNextFetches(n: GwNext, wantQuota: boolean, now = Date.now()): GwFetch[] {
  return [...n.ws, ...(wantQuota ? [...n.quota.filter((q) => now >= q.until).map(({ until: _, ...f }) => f), ...(n.fill ?? [])] : [])];
}

// 清单另记一份同机房边缘缓存 (#23241 第四刀, 同 #2174 列工作区清单): 实例内存只在同一 isolate 有用, 人员池前后两次常落不同实例 (12-27 15–18 时 GET 75–114 次/时对 POST 95–157 次/时, 几乎每次都两拍),
// 换了实例也一拍代取, 不再先进 Hub 问清单; 清单里有网关令牌, 只存服务端密钥封的密文 (密钥带令牌摘要, 别的令牌那条换过来解不开), 权限与清单对不对仍由 Hub 在 fill 里按 used 判
const NEXT_HOST = "https://gw-next.aioa.internal/";
export type NextEdge = { store: Pick<Cache, "match" | "put" | "delete">; secret: string };
const nextKey = (edge: NextEdge, who: string) => `${edge.secret}\ngw-next\n${who}`;

/** Worker 实例内存里按令牌记的清单; 带 edge 时同机房边缘再记一份, 内存没有再看边缘 (命中回填内存)。 */
export class GwNextCache {
  private readonly m = new Map<string, { n: GwNext; at: number }>();

  get(who: string, now = Date.now()): GwNext | null {
    const x = this.m.get(who);
    if (!x) return null;
    if (now - x.at > GW_NEXT_TTL_MS) return (this.m.delete(who), null);
    return x.n;
  }

  async find(who: string, edge: NextEdge | null, now = Date.now()): Promise<GwNext | null> {
    const hit = this.get(who, now);
    if (hit || !edge) return hit;
    const res = await edge.store.match(NEXT_HOST + who).catch(() => undefined);
    const v = (await res?.json().catch(() => null)) as { at?: unknown; sealed?: unknown } | null | undefined;
    if (!v || typeof v.at !== "number" || now - v.at > GW_NEXT_TTL_MS || typeof v.sealed !== "string") return null;
    const n = parseGwNext(await unseal(nextKey(edge, who), v.sealed).catch(() => null));
    if (n) this.remember(who, n, v.at);
    return n;
  }

  set(who: string, n: GwNext | null, now = Date.now()): void {
    if (!n) return void this.m.delete(who);
    this.remember(who, n, now);
  }

  /** 内存与边缘同改; 空就两处都删。 */
  async save(who: string, n: GwNext | null, edge: NextEdge | null, now = Date.now()): Promise<void> {
    this.set(who, n, now);
    if (!edge) return;
    if (!n) return void (await edge.store.delete(NEXT_HOST + who).catch(() => false));
    const body = JSON.stringify({ at: now, sealed: await seal(nextKey(edge, who), JSON.stringify(n)) });
    await edge.store.put(NEXT_HOST + who, new Response(body, { headers: { "Cache-Control": `max-age=${GW_NEXT_TTL_MS / 1000}` } })).catch(() => undefined);
  }

  private remember(who: string, n: GwNext, at: number): void {
    if (this.m.size >= GW_NEXT_MAX && !this.m.has(who)) this.m.clear();
    this.m.set(who, { n, at });
  }

  drop(who: string): void {
    this.m.delete(who);
  }
}

/** 按 Authorization 头记 (摘要, 不存原文)。 */
export async function gwNextWho(auth: string | null): Promise<string | null> {
  if (!auth) return null;
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(auth));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
