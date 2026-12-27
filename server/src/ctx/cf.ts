import { CAP_CF_QUOTA, CTX_CF_PREV_Q, PATH_CTX_CF, type CfSqlReport, type CfUsage, type CtxCfReport, type CtxGrant } from "@hx-aioa/protocol";
import { CF_LIMITS, cfUsage, cfUsageBetween } from "../api-cf";
import { cfCached } from "../cf-cache";
import { CODE_FORBIDDEN, GET } from "../constants";
import type { Core } from "../core";
import type { Env } from "../env";
import { ApiFail, json } from "../http";
import { cfSrcOf, meterAllOf, type CfSubUser } from "./cf-cover";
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

/** Worker 问主 Hub 只要本地那几样 (#23111): 主 Hub 回包头带同名头表示交回的是 CfBase, Worker 自己对账; 外部带来的在入口剥掉。 */
export const HEADER_CF_LITE = "X-Aioa-Cf-Lite";

/** 主 Hub 才有的几样: 用量开关, 子号名单, 本实例 SQL 计量, 库大小; 其余 (CF 账单, 满载曲线, 各实例计量, 流水补回) 只要 env。 */
export type CfBase = { on: boolean; users: CfSubUser[]; own?: CfSqlReport; hubBytes: number };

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

/** 主 Hub 里取 CfBase: 只读内存与本地库, 不等网络。 */
export async function cfBase(core: Core, prev: boolean, now: number): Promise<CfBase> {
  const on = await capOn(core, CAP_CF_QUOTA);
  const own = core.meter ? await core.meter.report(now, prev) : undefined;
  return { on, users: cfSrcOf(core).users, ...(own ? { own } : {}), hubBytes: core.dbSize() };
}

/** 用 CfBase 拼整份报表: 主 Hub 里 (有切面时) 和 Worker 里 (#23111) 共用一份, 数字同源同口径。 */
export async function cfCompose(env: Env, base: CfBase, prev: boolean, now: number): Promise<CtxCfReport> {
  const on = base.on;
  // #1906: 用量, 满载曲线与计量对账互不依赖, 一起发出去再等; 每段照旧实时取, 数字不变旧
  const usageP = (!on ? Promise.resolve({ configured: false as const }) : prev ? prevUsage(env, now) : cfUsage(env, now, base.hubBytes)).then(
    (u) => ({ usage: u }),
    (e) => ({ usageError: errOf(e) }),
  );
  const fullOn = !!(on && env.CF_API_TOKEN && env.CF_ACCOUNT_ID);
  const tl = fullOn ? fullTimeline(env, prev, now) : undefined;
  tl?.catch(() => undefined); // 失败在 fullLoad 里接住, 这里只防未处理的拒绝
  const all = base.own ? await meterAllOf({ env, users: base.users }, base.own, prev, now) : undefined;
  // 满载推算 (#1511): 只在用量开着且配了 CF 令牌时算, 查不到只缺 full
  const full = fullOn ? await fullLoad(env, prev, now, all?.cover, tl).then((f) => ({ full: f }), (e) => ({ fullError: errOf(e) })) : {};
  const usage = await usageP;
  return { prev, ...usage, ...(all ?? {}), ...full };
}

/** core:cf-issuer-read: 颁发人账号能登录读 /cf/sql, 令牌就能读同一份; 用量查不到只缺 usage。 */
async function load(core: Core, x: { grant: CtxGrant; prev: boolean; now: number }): Promise<{ report?: CtxCfReport; deny?: string }> {
  return { report: await cfCompose(core.env, await cfBase(core, x.prev, x.now), x.prev, x.now) };
}

/** GET /ctx/cf[?prev=1] (#1106): 要 read; CF 行读写, 请求, 时长与 SQL 计量 (入口 + 语句), 切点 agent.cf.read。
 * Worker 带 HEADER_CF_LITE 来问且切点只跑 core: 时 (#23111), 只交回 CfBase, 账单与对账的网络等待挪到 Worker, 不算主 DO 时长。 */
export async function cfRead(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const prev = c.url.searchParams.get(CTX_CF_PREV_Q) === "1";
  const input = { grant: c.grant, prev, now: Date.now() };
  if (c.req.headers.get(HEADER_CF_LITE) === ON && aop.bare(c.core, "agent.cf.read", input)) {
    const res = json(await cfBase(c.core, prev, input.now));
    res.headers.set(HEADER_CF_LITE, ON);
    return res;
  }
  const out = await aop.run(c.core, "agent.cf.read", input, (x) => load(c.core, x));
  if (out.deny || !out.report) throw new ApiFail(403, CODE_FORBIDDEN, out.deny ?? "没有可读的 CF 计量");
  return json(out.report);
}

/** Worker 侧 GET /ctx/cf (#23111): 先问主 Hub 要 CfBase (鉴权与切面照旧在 Hub), 账单, 满载曲线, Watcher 与子号计量, 流水补回都在 Worker 等;
 * Hub 没交回 CfBase (有切面, 出错, 旧版本) 就原样转回; Worker 拼报表出错退回整份走 Hub。 */
export async function cfViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, env: Env | undefined, now = Date.now()): Promise<Response | null> {
  if (!env || req.method !== GET || url.pathname !== PATH_CTX_CF || req.headers.has(HEADER_UPGRADE)) return null;
  const ask = new Headers(headers);
  ask.set(HEADER_CF_LITE, ON);
  const res = await hub.fetch(new Request(req, { headers: ask }));
  if (res.headers.get(HEADER_CF_LITE) !== ON) return res;
  const prev = url.searchParams.get(CTX_CF_PREV_Q) === "1";
  try {
    const base = (await res.json()) as CfBase;
    return json(await cfCompose(env, base, prev, now));
  } catch (e) {
    console.error("Worker 拼 CF 报表失败, 退回主 Hub:", errOf(e));
    return hub.fetch(new Request(req, { headers }));
  }
}
