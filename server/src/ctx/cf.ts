import { CAP_CF_QUOTA, CTX_CF_PREV_Q, type CfUsage, type CtxCfReport, type CtxGrant } from "@hx-aioa/protocol";
import { CF_LIMITS, cfUsage, cfUsageBetween } from "../api-cf";
import { cfCached } from "../cf-cache";
import { CODE_FORBIDDEN } from "../constants";
import type { Core } from "../core";
import { ApiFail, json } from "../http";
import { meterAll } from "./cf-cover";
import { fullLoad, fullTimeline } from "./cf-full";
import { errCtxPermMissing } from "./constants";
import { aop } from "../aop/run";
import { capOn } from "../deploy-caps";
import type { CtxReq } from "./route";

const DAY_MS = 86_400_000;
// 前一天的用量不会再变, 和当天一样缓存 10 分钟, 免得连着跑几次都去查 CF
const PREV_CACHE_MS = 10 * 60_000;
const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 前一天 (UTC 日) 的全账号用量, 形状同当天, 没有按 worker 拆分。 */
async function prevUsage(core: Core, now: number): Promise<CfUsage> {
  const env = core.env;
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) return { configured: false };
  const end = Math.floor(now / DAY_MS) * DAY_MS;
  const day = new Date(end - DAY_MS).toISOString().slice(0, 10);
  return cfCached(`usage-prev:${day}`, PREV_CACHE_MS, now, async () => {
    const used = await cfUsageBetween(env, end - DAY_MS, end);
    const items = CF_LIMITS.filter((l) => l.key in used).map((l) => ({ ...l, used: used[l.key] ?? 0 }));
    return { configured: true, at: now, day, items };
  });
}

/** core:cf-issuer-read: 颁发人账号能登录读 /cf/sql, 令牌就能读同一份; 用量查不到只缺 usage。 */
async function load(core: Core, x: { grant: CtxGrant; prev: boolean; now: number }): Promise<{ report?: CtxCfReport; deny?: string }> {
  const on = await capOn(core, CAP_CF_QUOTA);
  // #1906: 用量, 满载曲线与计量对账互不依赖, 一起发出去再等 (原来四段依次等, 主 Hub 在每段网络等待里都算时长); 每段照旧实时取, 数字不变旧
  const usageP = (!on ? Promise.resolve({ configured: false as const }) : x.prev ? prevUsage(core, x.now) : cfUsage(core.env, x.now, core.dbSize())).then(
    (u) => ({ usage: u }),
    (e) => ({ usageError: errOf(e) }),
  );
  const fullOn = !!(on && core.env.CF_API_TOKEN && core.env.CF_ACCOUNT_ID);
  const tl = fullOn ? fullTimeline(core.env, x.prev, x.now) : undefined;
  tl?.catch(() => undefined); // 失败在 fullLoad 里接住, 这里只防未处理的拒绝
  const own = core.meter ? await core.meter.report(x.now, x.prev) : undefined;
  const all = own ? await meterAll(core, own, x.prev, x.now) : undefined;
  // 满载推算 (#1511): 只在用量开着且配了 CF 令牌时算, 查不到只缺 full
  const full = fullOn ? await fullLoad(core.env, x.prev, x.now, all?.cover, tl).then((f) => ({ full: f }), (e) => ({ fullError: errOf(e) })) : {};
  const usage = await usageP;
  return { report: { prev: x.prev, ...usage, ...(all ?? {}), ...full } };
}

/** GET /ctx/cf[?prev=1] (#1106): 要 read; CF 行读写, 请求, 时长与 SQL 计量 (入口 + 语句), 切点 agent.cf.read。 */
export async function cfRead(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const prev = c.url.searchParams.get(CTX_CF_PREV_Q) === "1";
  const out = await aop.run(c.core, "agent.cf.read", { grant: c.grant, prev, now: Date.now() }, (x) => load(c.core, x));
  if (out.deny || !out.report) throw new ApiFail(403, CODE_FORBIDDEN, out.deny ?? "没有可读的 CF 计量");
  return json(out.report);
}
