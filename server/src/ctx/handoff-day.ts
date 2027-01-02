import { HANDOFF_KEEP_DAYS, HANDOFF_QUANT_DAYS, HANDOFF_SINCE, PATH_HANDOFF_QUANT, QUANT_DAY_MS, handoffDayBody, handoffQuant, handoffShadowCore, quantDayOf, type HandoffDay, type HandoffDayBody, type HandoffMissWhy, type HandoffQuant } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, GET } from "../constants";
import { type Core, OWNER, type Route, route } from "../core";
import { SEP, vpsStore } from "../feed-store";
import { ApiFail, json } from "../http";
import { aop } from "../aop/run";
import { errCtxPermMissing } from "./constants";
import { HANDOFF_OBS_KEEP_MS, obsPrune, obsRange } from "./handoff-store";
import { dayStartOf, hasQuantDay, putQuantDay, quantDays } from "./quant-day";
import { guardedReader } from "./read";
import type { CtxReq } from "./route";

// 交接每日汇总 (#2420): 过完 3 天 (落定后 24 小时的再派与追问已定) 的那天按件汇成样本, 先存主人 VPS (pstore, 留 30 天), 存不进写 Hub 的 quant_day (kind handoff, 也留 30 天)
// 读: 归档了的取归档 (VPS 与 quant_day 合起来), 还没归档的从观测行现算; 没有样本的天 (起记前, 这天没有交接, VPS 不在取不到) 写进 missing, 不当 0
export const NS_HANDOFF_DAY = "aioa.handoff_day";
const KEY_DAY = "d";
const SETTLE_DAYS = 3;
const BACK_DAYS = Math.floor(HANDOFF_OBS_KEEP_MS / QUANT_DAY_MS) - 1;
const LIST_LIMIT = HANDOFF_KEEP_DAYS * 2;
const PRUNE_BACK = 2;
const dayKey = (day: string) => [KEY_DAY, day].join(SEP);

/** 一天的样本: 这天起两天内的观测行按件算, 每件过检测器 handoff.detect (影子模式, 命中只记进样本)。 */
export async function handoffDayOf(core: Core, dayStart: number, now = Date.now(), miss?: { vps: boolean }): Promise<HandoffDayBody> {
  const day = quantDayOf(dayStart);
  const rows = await obsRange(core, dayStart, Math.min(now + 1, dayStart + SETTLE_DAYS * QUANT_DAY_MS), miss);
  const body = handoffDayBody(rows, dayStart, QUANT_DAY_MS);
  for (const t of body.topics) {
    const mine = rows.filter((r) => r.topic === t.topic && r.at >= dayStart && r.at < dayStart + QUANT_DAY_MS);
    t.hits = (await aop.run(core, "handoff.detect", { day, topic: t, rows: mine }, async (x) => ({ hits: handoffShadowCore(x.topic) }))).hits;
  }
  return body;
}

/** VPS 里存着的天 (按天的键列一次); VPS 不在抛。 */
async function vpsDays(core: Core): Promise<Map<string, HandoffDayBody>> {
  const r = await vpsStore(core, NS_HANDOFF_DAY, { op: "list", seg: [KEY_DAY, ""].join(SEP), since: 0, limit: LIST_LIMIT });
  return new Map((r.records ?? []).map((x) => [x.key.split(SEP)[1] ?? "", x.value as HandoffDayBody]));
}

/** 每天的 cron: 补记过完 3 天还没归档且有样本的天 (观测行还在的 6 天内), 先交 VPS, 交不进写 quant_day; 再删 7 天前的观测行与 VPS 里 30 天前的天。 */
export async function handoffDaysFill(core: Core, now = Date.now()): Promise<{ vps: number; local: number }> {
  const sql = core.ctx.store.sql;
  const today = dayStartOf(now);
  const vps = await vpsDays(core).catch(() => null);
  const out = { vps: 0, local: 0 };
  for (let i = BACK_DAYS; i >= SETTLE_DAYS; i--) {
    const d = today - i * QUANT_DAY_MS;
    const day = quantDayOf(d);
    if (vps?.has(day) || hasQuantDay(sql, "handoff", d)) continue;
    const body = await handoffDayOf(core, d, now);
    if (!body.topics.length) continue;
    const put = vps ? await vpsStore(core, NS_HANDOFF_DAY, { op: "put", records: [{ key: dayKey(day), value: body }] }).then(() => true, () => false) : false;
    if (put) out.vps++;
    else (putQuantDay(sql, "handoff", d, body), out.local++);
  }
  await obsPrune(core, now);
  if (vps) for (let i = 0; i < PRUNE_BACK; i++) await vpsStore(core, NS_HANDOFF_DAY, { op: "delete", seg: dayKey(quantDayOf(today - (HANDOFF_KEEP_DAYS + i) * QUANT_DAY_MS)) }).catch(() => undefined);
  return out;
}

/** 切点 handoff.quant.read 的 core:handoff-days: 近 days 天每天一份样本; 归档的优先, 观测行还在的现算, 都没有记进 missing, 原因记进 why (只看已经读过的, 不多读一行)。 */
async function load(core: Core, x: { uid: string; days: number; now: number }): Promise<{ since: number; now: number; days: HandoffDay[]; missing: string[]; why: Record<string, HandoffMissWhy> }> {
  const sql = core.ctx.store.sql;
  const today = dayStartOf(x.now);
  const since = today - (x.days - 1) * QUANT_DAY_MS;
  const local = new Map(quantDays(sql, "handoff", since, x.now).days.map((d) => [d.day, d.body]));
  const settled = today - SETTLE_DAYS * QUANT_DAY_MS;
  let vpsOut = false;
  const vps = since <= settled ? await vpsDays(core).catch(() => ((vpsOut = true), new Map<string, HandoffDayBody>())) : new Map<string, HandoffDayBody>();
  const days: HandoffDay[] = [];
  const missing: string[] = [];
  const why: Record<string, HandoffMissWhy> = {};
  for (let d = since; d <= today; d += QUANT_DAY_MS) {
    const day = quantDayOf(d);
    const miss = { vps: false };
    const fresh = d > x.now - HANDOFF_OBS_KEEP_MS;
    const body = local.get(day) ?? vps.get(day) ?? (fresh ? await handoffDayOf(core, d, x.now, miss) : undefined);
    if (body?.topics.length) days.push({ day, body });
    else (missing.push(day), (why[day] = missWhy(d, fresh ? miss.vps : vpsOut)));
  }
  return { since, now: x.now, days, missing, why };
}

/** 缺的天的原因: 整天在起记前; 该读的 VPS 取不到; 否则就是这天没有交接。 */
export const missWhy = (dayStart: number, vpsOut: boolean): HandoffMissWhy => (dayStart + QUANT_DAY_MS <= HANDOFF_SINCE ? "before" : vpsOut ? "unread" : "none");

const daysOf = (url: URL): number => {
  const raw = url.searchParams.get("days");
  const n = raw === null ? HANDOFF_QUANT_DAYS : Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > HANDOFF_KEEP_DAYS) throw new ApiFail(400, CODE_BAD_REQUEST, `days 要是 1 到 ${HANDOFF_KEEP_DAYS} 的整数`);
  return n;
};

/** 先过切点 (插件可改口径或加天), 再按看的人能看哪些群收窄后算分位。 */
async function quantFor(core: Core, uid: string, days: number, sees: (room: string) => boolean, now = Date.now()): Promise<HandoffQuant> {
  const out = await aop.run(core, "handoff.quant.read", { uid, days, now }, (x) => load(core, x));
  return handoffQuant(out.days, out, sees);
}

/** GET /api/v1/dispatch/handoff-quant?days=14: 只给主人。 */
export const HANDOFF_QUANT_ROUTES: Route[] = [route(GET, PATH_HANDOFF_QUANT, OWNER, async ({ core, url }) => json(await quantFor(core, core.users.ownerId(), daysOf(url), () => true)))];

/** GET /api/v1/ctx/dispatch/handoff-quant: 外接令牌 (要 read) 只给它读得到的群。 */
export async function ctxHandoffQuant(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const rd = await guardedReader(c);
  return json(await quantFor(c.core, c.grant.uid, daysOf(c.url), (room) => rd.sees(room)));
}
