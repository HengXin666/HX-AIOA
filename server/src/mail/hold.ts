import { MAIL_HOLD_DONE_SUFFIX, MAIL_HOLD_MS, MAIL_HOLD_SUFFIX, MAX_TITLE_LENGTH, digestMail, type MailBatchReply, type MailHoldItem, type MailHoldReply, type MailInput, type MailInReply, type MailReach } from "@hx-aioa/protocol";
import { unseal } from "../gh/crypto";
import { CONF_T } from "./d1";

// 收信先在主人 VPS 合批 (#2021), Worker 侧: 有直连地址就把这封挂到 hxoad (POST mailhold), 拿到整批的 (领头) 一次进 Hub,
// 其余等领头报完事; 没地址, 连不上, 3 秒没回头, hxoad 不认, 或那批没进成, 都照原路 rpc mailIn。每封都带同一个 key, Hub 按它去重。
// hxoad 只挂请求不存信: 这封的 email() 等到确认进了 Hub 才返回, 原路也失败就抛错让 CF 退回重投 (同改前)。

export type MailHub = {
  mailIn(input: MailInput, opt?: { key?: string; ask?: boolean }): Promise<MailInReply>;
  mailBatch(items: MailHoldItem[]): Promise<MailBatchReply>;
};
type Net = typeof fetch;
type Reach = MailReach & { at: number };

/**
 * 合批总开关 (#2021 止血): 关着时 email() 照改前逐封 rpc mailIn, 不碰 hxoad, 不问直连地址, 不读写 D1。
 * 线上 Worker 经 CF → VPS 上的 WAF 连 hxoad, 挂着的请求 3 s 内拿不到回头, 每封白晚 3 s 再回落;
 * 换上能早回头的通路并实测 (头 < 1 s, 计量出现 rpc mailBatch) 之前保持关。
 */
export const MAIL_HOLD_ON = false;

/** 直连地址存邮件 D1 设置表的键 (冷 isolate 也能直接合批, 不必先进 Hub 一次)。 */
export const REACH_KEY = "vps_reach";
const REACH_TTL_MS = 6 * 3_600_000;
// hxoad 不认 (旧版 404, 令牌失效 401/403) 后这么久不再试
const OFF_MS = 10 * 60_000;
// 连上 hxoad 到它回头 (收下这封) 的上限; 超过当 VPS 不在
export const HOLD_HEAD_MS = 3_000;
// hxoad 等领头回报的上限 (同 hxoad), 挂着的总上限 = 窗口 + 等上一批回报 + 余量
const DONE_MS = 10_000;
export const HOLD_TOTAL_MS = MAIL_HOLD_MS + DONE_MS + 5_000;
const NO_SUBJECT = "(无主题)";
const OFF_STATUS = new Set([401, 403, 404]);

/** Worker 实例内存: 直连地址与 "hxoad 不认, 到这个时刻前不试"。 */
export class MailHoldCache {
  reach: Reach | null = null;
  offUntil = 0;
}
const cache = new MailHoldCache();

export type HoldDeps = { on?: boolean; db?: D1Database; secret?: string; net?: Net; cache?: MailHoldCache; now?: number; key?: string; headMs?: number; totalMs?: number };

/** 改前要响铃的那类 (认出验证码且不是冒充): 不等窗口, hxoad 当场封批。 */
export function urgentMail(input: MailInput): boolean {
  if (input.spoof) return false;
  const subject = (input.subject ?? "").trim().slice(0, MAX_TITLE_LENGTH) || NO_SUBJECT;
  return !!digestMail({ subject, from: input.from.trim().toLowerCase(), name: input.name, html: input.html, text: input.text, ts: input.ts ?? Date.now(), code: input.code }).otp;
}

const reachOk = (v: unknown): v is MailReach => !!v && typeof (v as MailReach).base === "string" && !!(v as MailReach).base && typeof (v as MailReach).token === "string" && !!(v as MailReach).token;

async function reachOf(c: MailHoldCache, db: D1Database | undefined, now: number): Promise<MailReach | null> {
  if (c.reach && now - c.reach.at <= REACH_TTL_MS) return c.reach;
  if (!db) return null;
  try {
    const row = await db.prepare(`SELECT v FROM ${CONF_T} WHERE k = ?`).bind(REACH_KEY).first<{ v: string }>();
    const v: unknown = row ? JSON.parse(row.v) : null;
    if (!reachOk(v)) return null;
    c.reach = { base: v.base, token: v.token, at: now };
    return c.reach;
  } catch {
    return null;
  }
}

async function learn(c: MailHoldCache, db: D1Database | undefined, r: MailReach, now: number): Promise<void> {
  const same = c.reach?.base === r.base && c.reach.token === r.token;
  c.reach = { base: r.base, token: r.token, at: now };
  if (same || !db) return;
  await db
    .prepare(`INSERT INTO ${CONF_T} (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`)
    .bind(REACH_KEY, JSON.stringify({ base: r.base, token: r.token }))
    .run()
    .catch(() => undefined);
}

async function forget(c: MailHoldCache, db: D1Database | undefined): Promise<void> {
  c.reach = null;
  await db?.prepare(`DELETE FROM ${CONF_T} WHERE k = ?`).bind(REACH_KEY).run().catch(() => undefined);
}

type Held = MailHoldReply | { off: number } | null;

/** 挂到 hxoad: headMs 内要回头 (200 头), 总共 totalMs 内要有结果; 回 hxoad 的答复, 不认回 off, 其余 null。 */
async function hold(url: string, token: string, body: unknown, net: Net, headMs: number, totalMs: number): Promise<Held> {
  const ctl = new AbortController();
  const head = setTimeout(() => ctl.abort(), headMs);
  const total = setTimeout(() => ctl.abort(), totalMs);
  try {
    const res = await net(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
    clearTimeout(head);
    if (OFF_STATUS.has(res.status)) return { off: res.status };
    if (!res.ok) return null;
    const r = (await res.json()) as MailHoldReply;
    return r && typeof r === "object" ? r : null;
  } finally {
    clearTimeout(head);
    clearTimeout(total);
  }
}

/** 领头: 整批一次进 Hub, 报前几封进了; 返回自己那封进没进。 */
async function lead(hub: MailHub, r: { lead: string; items: MailHoldItem[] }, key: string, done: (n: number) => Promise<unknown>): Promise<boolean> {
  const items = Array.isArray(r.items) ? r.items : [];
  const n = items.length ? await hub.mailBatch(items).then((x) => x.ids.length).catch(() => 0) : 0;
  await done(n).catch(() => undefined);
  const mine = items.findIndex((x) => x.key === key);
  return mine >= 0 && mine < n;
}

/** Worker 的 email 入口 (#2021): 经 hxoad 合批进 Hub, 不成照原路 rpc mailIn; 这封确认进了 Hub 才返回。 */
export async function mailViaHold(hub: MailHub, input: MailInput, deps: HoldDeps = {}): Promise<void> {
  if (!(deps.on ?? MAIL_HOLD_ON)) {
    await hub.mailIn(input);
    return;
  }
  const c = deps.cache ?? cache;
  const now = deps.now ?? Date.now();
  const key = deps.key ?? crypto.randomUUID();
  const net = deps.net ?? fetch;
  const reach = deps.secret && now >= c.offUntil ? await reachOf(c, deps.db, now) : null;
  if (reach && deps.secret) {
    const token = await unseal(deps.secret, reach.token).catch(() => null);
    if (!token) await forget(c, deps.db);
    else {
      const body = { key, input, now: urgentMail(input), window_ms: MAIL_HOLD_MS };
      const r = await hold(reach.base + MAIL_HOLD_SUFFIX, token, body, net, deps.headMs ?? HOLD_HEAD_MS, deps.totalMs ?? HOLD_TOTAL_MS).catch(() => null);
      if (r && "off" in r) {
        c.offUntil = now + OFF_MS;
        if (r.off !== 404) await forget(c, deps.db);
      } else if (r && "ok" in r && r.ok === true) return;
      else if (r && "lead" in r) {
        const done = (n: number) => net(reach.base + MAIL_HOLD_DONE_SUFFIX, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ id: r.lead, n }), signal: AbortSignal.timeout(HOLD_HEAD_MS) }).then((x) => x.body?.cancel());
        if (await lead(hub, r, key, done)) return;
      }
    }
  }
  const out = await hub.mailIn(input, { key, ...(reach ? {} : { ask: true }) });
  if (out.reach) await learn(c, deps.db, out.reach, now);
}
