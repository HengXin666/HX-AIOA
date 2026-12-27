import { CAP_CF_QUOTA, CTX_CF_PREV_Q, PATH_CTX_CF, type CfSqlReport, type CfTimeline, type CfUsage, type CtxCfReport, type CtxGrant } from "@hx-aioa/protocol";
import { CF_LIMITS, cfUsage, cfUsageBetween } from "../api-cf";
import { cfCached } from "../cf-cache";
import { CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_NOT_FOUND, GET, POST } from "../constants";
import type { Core } from "../core";
import type { Env } from "../env";
import { ApiFail, json, readJson } from "../http";
import { watcher as watcherOf } from "../bus/hub-bus";
import { billFor, meterAllOf, type CfSrc } from "./cf-cover";
import { fullLoad, fullTimeline } from "./cf-full";
import { errCtxPermMissing, HEADER_UPGRADE } from "./constants";
import { aop } from "../aop/run";
import { capOn } from "../deploy-caps";
import type { HubStub } from "./agents-route";
import type { CtxReq } from "./route";

const DAY_MS = 86_400_000;
// 前一天的用量不会再变, 和当天一样缓存 10 分钟, 免得连着跑几次都去查 CF
const PREV_CACHE_MS = 10 * 60_000;
const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ON = "1";
const BEARER = /^Bearer\s+\S/i;

/** Worker 代取后交回主 Hub 的路径与内部头 (#23111): 只有 Worker 会加, 外部带来的在入口剥掉。 */
export const PATH_CTX_CF_FILL = `${PATH_CTX_CF}/fill`;
export const HEADER_CF_FILL = "X-Aioa-Cf-Fill";

/** Worker 先取好的几样 (#23111): 都只要 env, 与主 Hub 里自己取的同源同缓存; 每样带错就照样带错, 主 Hub 不再重取。 */
export type CfPre = { usage?: CfUsage; usageError?: string; tl?: CfTimeline; tlError?: string; bill?: NonNullable<NonNullable<CfSrc["pre"]>["bill"]>; watch?: CfSqlReport | null };

/** 主 Hub 里的对账入参: env 与子号名单 (#23111 起对账只吃这两样)。 */
export const cfSrcOf = (core: Core): CfSrc => ({ env: core.env, users: (core.users.list?.() ?? []).map((u) => ({ id: u.id, name: u.name, role: u.role })) });
export const meterAll = (core: Core, own: CfSqlReport, prev: boolean, now: number) => meterAllOf(cfSrcOf(core), own, prev, now);

/** 前一天 (UTC 日) 的全账号用量, 形状同当天, 没有按 worker 拆分。 */
async function prevUsage(env: Env, now: number): Promise<CfUsage> {
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) return { configured: false };
  const end = Math.floor(now / DAY_MS) * DAY_MS;
  const day = new Date(end - DAY_MS).toISOString().slice(0, 10);
  return cfCached(`usage-prev:${day}`, PREV_CACHE_MS, now, async () => {
    const used = await cfUsageBetween(env, end - DAY_MS, end);
    const items = CF_LIMITS.filter((l) => l.key in used).map((l) => ({ ...l, used: used[l.key] ?? 0 }));
    return { configured: true, at: now, day, items };
  });
}

/** 网络那几样 (用量, 满载曲线, 账单对象, Watcher 计量) 一起取; Worker 里调 (#23111), 结果可 JSON 传给主 Hub。 */
export async function cfPrefetch(env: Env, prev: boolean, now: number): Promise<CfPre> {
  const watch = watcherOf(env);
  const [u, tl, bill, w] = await Promise.all([
    (prev ? prevUsage(env, now) : cfUsage(env, now)).then((usage) => ({ usage }), (e) => ({ usageError: errOf(e) })),
    fullTimeline(env, prev, now).then((tl) => ({ tl }), (e) => ({ tlError: errOf(e) })),
    billFor(env, prev, now),
    watch ? watch.meterReport(prev).catch(() => null) : Promise.resolve(null),
  ]);
  return { ...u, ...tl, bill, watch: w };
}

/** core:cf-issuer-read: 颁发人账号能登录读 /cf/sql, 令牌就能读同一份; 用量查不到只缺 usage。pre 是 Worker 先取好的 (#23111), 给了就不在主 Hub 里等网络。 */
async function load(core: Core, x: { grant: CtxGrant; prev: boolean; now: number }, pre?: CfPre): Promise<{ report?: CtxCfReport; deny?: string }> {
  const env = core.env;
  const on = await capOn(core, CAP_CF_QUOTA);
  const hubBytes = core.dbSize();
  // #1906: 用量, 满载曲线与计量对账互不依赖, 一起发出去再等 (原来四段依次等, 主 Hub 在每段网络等待里都算时长); 每段照旧实时取, 数字不变旧
  const usageP: Promise<{ usage: CfUsage } | { usageError: string }> = !on
    ? Promise.resolve({ usage: { configured: false as const } })
    : pre && ("usage" in pre || "usageError" in pre)
      ? Promise.resolve(pre.usage ? { usage: pre.usage.configured && !x.prev ? { ...pre.usage, storage: { ...pre.usage.storage!, hubBytes } } : pre.usage } : { usageError: pre.usageError ?? "" })
      : (x.prev ? prevUsage(env, x.now) : cfUsage(env, x.now, hubBytes)).then((u) => ({ usage: u }), (e) => ({ usageError: errOf(e) }));
  const fullOn = !!(on && env.CF_API_TOKEN && env.CF_ACCOUNT_ID);
  const tl = !fullOn ? undefined : pre?.tl ? Promise.resolve(pre.tl) : pre?.tlError !== undefined ? Promise.reject(new Error(pre.tlError)) : fullTimeline(env, x.prev, x.now);
  tl?.catch(() => undefined); // 失败在 fullLoad 里接住, 这里只防未处理的拒绝
  const own = core.meter ? await core.meter.report(x.now, x.prev) : undefined;
  const src: CfSrc = { ...cfSrcOf(core), ...(pre ? { pre: { ...(pre.bill ? { bill: pre.bill } : {}), ...("watch" in pre ? { watch: pre.watch ?? null } : {}) } } : {}) };
  const all = own ? await meterAllOf(src, own, x.prev, x.now) : undefined;
  // 满载推算 (#1511): 只在用量开着且配了 CF 令牌时算, 查不到只缺 full
  const full = fullOn ? await fullLoad(env, x.prev, x.now, all?.cover, tl).then((f) => ({ full: f }), (e) => ({ fullError: errOf(e) })) : {};
  const usage = await usageP;
  return { report: { prev: x.prev, ...usage, ...(all ?? {}), ...full } };
}

function needRead(c: CtxReq): boolean {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  return c.url.searchParams.get(CTX_CF_PREV_Q) === "1";
}

async function answer(c: CtxReq, prev: boolean, now: number, pre?: CfPre): Promise<Response> {
  const input = { grant: c.grant, prev, now };
  // 有切面时 Worker 代取的不用, 照原路在 core: 里现取 (切面可能改入参)
  const bare = !!pre && aop.bare(c.core, "agent.cf.read", input);
  const out = await aop.run(c.core, "agent.cf.read", input, (x) => load(c.core, x, bare ? pre : undefined));
  if (out.deny || !out.report) throw new ApiFail(403, CODE_FORBIDDEN, out.deny ?? "没有可读的 CF 计量");
  return json(out.report);
}

/** GET /ctx/cf[?prev=1] (#1106): 要 read; CF 行读写, 请求, 时长与 SQL 计量 (入口 + 语句), 切点 agent.cf.read。 */
export async function cfRead(c: CtxReq): Promise<Response> {
  const prev = needRead(c);
  return answer(c, prev, Date.now());
}

/** POST /ctx/cf/fill (#23111): 只收 Worker 带内部头交回的代取结果, 其余同 GET /ctx/cf; 外部直接打来 404。 */
export async function cfFill(c: CtxReq): Promise<Response> {
  if (c.req.headers.get(HEADER_CF_FILL) !== ON) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NOT_FOUND);
  const prev = needRead(c);
  const body = (await readJson(c.req)) as { now?: unknown; pre?: unknown } | null;
  const now = typeof body?.now === "number" ? body.now : Date.now();
  const pre = body?.pre && typeof body.pre === "object" ? (body.pre as CfPre) : undefined;
  return answer(c, prev, now, pre);
}

/** Worker 侧 GET /ctx/cf (#23111): 带令牌且配了 CF 令牌时, 用量, 满载曲线, 账单对象与 Watcher 计量先在 Worker 并行取 (不算主 DO 时长),
 * 再一拍交给主 Hub 的 /ctx/cf/fill 鉴权, 取本地计量, 对账出整份报表 (2 MB 级的报表不在 Worker 里解析, 免得超 CPU); 其余原样转。 */
export async function cfViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, env: Env | undefined, now = Date.now()): Promise<Response | null> {
  if (!env?.CF_API_TOKEN || !env.CF_ACCOUNT_ID || req.method !== GET || url.pathname !== PATH_CTX_CF || req.headers.has(HEADER_UPGRADE)) return null;
  if (!BEARER.test(req.headers.get("Authorization") ?? "")) return null;
  const prev = url.searchParams.get(CTX_CF_PREV_Q) === "1";
  const pre = await cfPrefetch(env, prev, now).catch(() => null);
  if (!pre) return null;
  const to = new URL(url);
  to.pathname = PATH_CTX_CF_FILL;
  const h = new Headers(headers);
  h.set(HEADER_CF_FILL, ON);
  h.set("Content-Type", "application/json");
  return hub.fetch(new Request(to, { method: POST, headers: h, body: JSON.stringify({ now, pre }) }));
}
