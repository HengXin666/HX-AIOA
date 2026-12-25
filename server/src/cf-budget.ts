import { CAP_CF_QUOTA, PATH_CF_HISTORY } from "@hx-aioa/protocol";
import { capOn } from "./deploy-caps";
import { CF_LIMITS, cfUsageBetween } from "./api-cf";
import { GET, POST } from "./constants";
import { type Core, OWNER, type Route, route } from "./core";
import { messageInput } from "./api-events";
import { clampInt, fail, json } from "./http";
import { systemNotice } from "./system-notice";

// CF 额度预算 (#169): 每项每天的目标与红线, 按占免费额度的比例; 改数要同步改 docs/deploy/cf-budget.md
export const CF_BUDGET: Record<string, { target: number; red: number }> = {
  rowsRead: { target: 0.05, red: 0.1 },
  rowsWritten: { target: 0.05, red: 0.1 },
  doRequests: { target: 0.05, red: 0.1 },
  workerRequests: { target: 0.05, red: 0.1 },
  doDuration: { target: 0.05, red: 0.1 },
};

const DAY_MS = 86_400_000;
const KEY_PREFIX = "cfday:";
const KEY_ALERT = "cf_budget_alert_day";
const KEEP_DAYS = 400;
const TOP = 8;
const BACKFILL_DAYS = 7;
const WEEK_DAYS = 7;
const SUNDAY = 0;
const PCT = 100;
const DEFAULT_DAYS = 30;
const SOURCE = { id: "system:cf", name: "CF 额度", icon: "cloud" };

export type CfDayItem = { key: string; label: string; used: number; limit: number; ratio: number; target: number; red: number; over: boolean };
// top: 当天 Hub 里最费的入口 (SQL 计量), 回看时一眼看出是谁
export type CfDay = { day: string; at: number; items: CfDayItem[]; over: string[]; top?: { entry: string; r: number; w: number; n: number }[] };

const dayOf = (ms: number) => new Date(Math.floor(ms / DAY_MS) * DAY_MS).toISOString().slice(0, 10);

/** 用量对照预算, 超红线的项名进 over。 */
export function judge(used: Record<string, number>): { items: CfDayItem[]; over: string[] } {
  const items = CF_LIMITS.map((l) => {
    const b = CF_BUDGET[l.key] ?? { target: 1, red: 1 };
    const u = used[l.key] ?? 0;
    const ratio = l.limit ? u / l.limit : 0;
    return { key: l.key, label: l.label, used: u, limit: l.limit, ratio, target: b.target, red: b.red, over: ratio > b.red };
  });
  return { items, over: items.filter((i) => i.over).map((i) => i.key) };
}

const pct = (x: number) => `${(x * PCT).toFixed(1)}%`;

function noticeText(title: string, d: Pick<CfDay, "items" | "over" | "top">): string {
  const lines = d.items.filter((i) => i.over).map((i) => `${i.label}: ${pct(i.ratio)} (红线 ${pct(i.red)})`);
  const top = (d.top ?? []).slice(0, 3).map((t) => `${t.entry} 读 ${t.r} 写 ${t.w}`);
  return [title, ...lines, ...(top.length ? ["最费的入口:", ...top] : [])].join("\n");
}

async function notify(core: Core, text: string): Promise<void> {
  const input = messageInput({ text });
  if (typeof input !== "string") await systemNotice(core, input, SOURCE);
}

/** 前一天 (UTC) Hub 计量按入口汇总, 读写从大到小。 */
async function topEntries(core: Core, now: number): Promise<CfDay["top"]> {
  const rep = await core.meter?.report(now, true);
  if (!rep) return undefined;
  const m = new Map<string, { r: number; w: number; n: number }>();
  // #1493: 溢出 rest 按入口也算进去
  for (const r of [...rep.rows, ...Object.entries(rep.rest ?? {}).map(([entry, x]) => ({ ...x, entry }))]) {
    const e = m.get(r.entry) ?? { r: 0, w: 0, n: rep.entries[r.entry] ?? 0 };
    e.r += r.r;
    e.w += r.w;
    m.set(r.entry, e);
  }
  return [...m].map(([entry, v]) => ({ entry, ...v })).sort((a, b) => b.r + b.w * PCT - (a.r + a.w * PCT)).slice(0, TOP);
}

/** 每天的 cron: 记下前一天 (UTC) 的用量与预算对照 (一行写入), 超红线时在系统通知群提醒; 第一次跑时补前 BACKFILL_DAYS 天。 */
export async function recordDay(core: Core, storage: DurableObjectStorage, now = Date.now()): Promise<CfDay | null> {
  const env = core.env;
  if (!(await capOn(core, CAP_CF_QUOTA))) return null;
  const end = Math.floor(now / DAY_MS) * DAY_MS;
  const day = dayOf(end - DAY_MS);
  if (!(await history(storage, 1)).length) {
    for (let i = BACKFILL_DAYS; i >= 2; i--) {
      const e = end - (i - 1) * DAY_MS;
      await storage.put(KEY_PREFIX + dayOf(e - DAY_MS), { day: dayOf(e - DAY_MS), at: now, ...judge(await cfUsageBetween(env, e - DAY_MS, e)) } satisfies CfDay);
    }
  }
  const used = await cfUsageBetween(env, end - DAY_MS, end);
  const rec: CfDay = { day, at: now, ...judge(used), top: await topEntries(core, now) };
  await storage.put(KEY_PREFIX + day, rec);
  const old = await storage.list({ prefix: KEY_PREFIX, end: KEY_PREFIX + dayOf(end - KEEP_DAYS * DAY_MS) });
  if (old.size) await storage.delete([...old.keys()]);
  if (rec.over.length) await notify(core, noticeText(`${day} (UTC) CF 额度超过预算红线:`, rec));
  // 每周回看 (#169): 记完周日那天 (UTC, 即周一早上的 cron) 发一份最近 7 天的周报
  if (new Date(end - DAY_MS).getUTCDay() === SUNDAY) await notify(core, weekly(await history(storage, WEEK_DAYS)));
  return rec;
}

/** 最近几天的周报: 每项的平均与最高 (占免费额度), 超线的天, 一周里最费的入口。 */
export function weekly(days: CfDay[]): string {
  if (!days.length) return "CF 额度周报: 还没有记录";
  const range = `${days[days.length - 1]!.day} 到 ${days[0]!.day}`;
  const lines = (days[0]?.items ?? []).map((it) => {
    const rs = days.map((d) => d.items.find((x) => x.key === it.key)?.ratio ?? 0);
    const avg = rs.reduce((a, b) => a + b, 0) / rs.length;
    const over = days.filter((d) => d.over.includes(it.key)).map((d) => d.day.slice(5));
    return `${it.label}: 平均 ${pct(avg)}, 最高 ${pct(Math.max(...rs))}${over.length ? `, 超线 ${over.join(" ")}` : ""}`;
  });
  const top = new Map<string, { r: number; w: number }>();
  for (const d of days) for (const t of d.top ?? []) {
    const e = top.get(t.entry) ?? { r: 0, w: 0 };
    e.r += t.r;
    e.w += t.w;
    top.set(t.entry, e);
  }
  const hot = [...top].sort((a, b) => b[1].r + b[1].w * PCT - (a[1].r + a[1].w * PCT)).slice(0, 3).map(([k, v]) => `${k} 读 ${v.r} 写 ${v.w}`);
  const bad = days.some((d) => d.over.length);
  return [`CF 额度周报 (${range}, UTC), 目标 5% 红线 10%: ${bad ? "有超线, 见下" : "都在红线内"}`, ...lines, ...(hot.length ? ["最费的入口:", ...hot] : [])].join("\n");
}

/** 当天用量过红线时提醒一次 (cron 每 30 分钟查), 不用等到第二天回看。 */
export async function budgetCheck(core: Core, storage: DurableObjectStorage, used: Record<string, number>, day: string): Promise<void> {
  const j = judge(used);
  if (!j.over.length || (await storage.get<string>(KEY_ALERT)) === day) return;
  await storage.put(KEY_ALERT, day);
  await notify(core, noticeText(`今天 (UTC) 的 CF 额度已过预算红线, 回看见 CF 额度记录:`, { ...j, top: undefined }));
}

/** 最近 days 天的记录, 新的在前。 */
export async function history(storage: DurableObjectStorage, days: number): Promise<CfDay[]> {
  const m = await storage.list<CfDay>({ prefix: KEY_PREFIX, reverse: true, limit: days });
  return [...m.values()];
}

export const CF_BUDGET_ROUTES: Route[] = [
  // 回看 (#169): 每天一条, 带预算对照与当天最费的入口; ?days= 默认 30
  route(GET, PATH_CF_HISTORY, OWNER, async (c) => {
    const st = c.core.meter?.store;
    if (!st) return fail(503, "没有 CF 用量记录");
    const days = clampInt(c.url.searchParams.get("days"), DEFAULT_DAYS, KEEP_DAYS);
    return json({ budget: CF_BUDGET, days: await history(st, days) });
  }),
  // 立即记一次前一天 (平时由每天的 cron 记), 第一次会补前几天
  route(POST, PATH_CF_HISTORY, OWNER, async (c) => {
    const st = c.core.meter?.store;
    if (!st) return fail(503, "没有 CF 用量记录");
    return json({ day: await recordDay(c.core, st) });
  }),
];
