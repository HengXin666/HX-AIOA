import { CLOUD_QUOTA_BATCH_MAX, cloudQuotaOf, cloudQuotaSettleDelay, type CloudAccountQuota } from "@hx-aioa/protocol";
import { Emitter } from "../../core/emitter";

// 额度的共用缓存与失效 (#187 #861): 插件侧栏, 接入窗口, 群右栏都读写这一份 (sessionStorage, 回到页面先显示旧值)
// why: 取不到 (q 为 null) 时的原因, 如超时或网关回错, 界面放在 "额度暂时取不到" 的提示里
export type QuotaEntry = { at: number; q: CloudAccountQuota | null; why?: string };
const KEY = "aioa.cloudAgent.quota.";
export const quotaKey = (gw: string, id: string) => `${gw}/${id}`;
export const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 缓存读回来先整理 (p12): 旧版本或别处写坏的条目 (null, 没有 at, q 是怪形状) 丢掉或整理, 渲染不再读到 undefined。 */
export function cleanQuotaCache(raw: unknown): Record<string, QuotaEntry> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, QuotaEntry> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== "object" || v === null) continue;
    const e = v as Record<string, unknown>;
    if (typeof e.at !== "number" || !Number.isFinite(e.at)) continue;
    out[id] = { at: e.at, q: cloudQuotaOf(e.q), ...(typeof e.why === "string" && e.why ? { why: e.why } : {}) };
  }
  return out;
}

export function readCache(gw: string): Record<string, QuotaEntry> {
  try {
    return cleanQuotaCache(JSON.parse(sessionStorage.getItem(KEY + gw) ?? "{}"));
  } catch {
    return {};
  }
}

/** 某个账号上次取不到的原因 (群右栏的悬停提示用); 取到了或还没取过是 undefined */
export const quotaWhy = (gw: string, id: string): string | undefined => readCache(gw)[id]?.why;

function write(gw: string, all: Record<string, QuotaEntry>): void {
  try {
    sessionStorage.setItem(KEY + gw, JSON.stringify(all));
  } catch {
    // 存不下只影响回到页面时的旧值
  }
}

// 写一条: 先并上存着的, 各处写的不互相盖掉
export function saveEntry(gw: string, id: string, q: CloudAccountQuota | null, why?: string): QuotaEntry {
  const e: QuotaEntry = { at: Date.now(), q, ...(q === null && why ? { why } : {}) };
  write(gw, { ...readCache(gw), [id]: e });
  return e;
}

type Got = Map<string, CloudAccountQuota | Error>;
export type QuotaLoaded = { entries: Record<string, QuotaEntry>; missed: boolean };

/** 取一批 (#1571): 每个账号的读数或取不到的原因写进共用缓存; 整批失败时每个账号都记这个原因。 */
export async function loadBatch(gw: string, ids: readonly string[], fetch: (gw: string, ids: readonly string[]) => Promise<Got>, _prev: (id: string) => QuotaEntry | undefined): Promise<QuotaLoaded> {
  let got: Got | null = null;
  let all: string | undefined;
  try {
    got = await fetch(gw, ids);
  } catch (e) {
    all = reasonOf(e);
  }
  const entries: Record<string, QuotaEntry> = {};
  for (const id of ids) {
    const r = got?.get(id);
    entries[id] = r && !(r instanceof Error) ? saveEntry(gw, id, r) : saveEntry(gw, id, null, all ?? reasonOf(r ?? new Error()));
  }
  return { entries, missed: false };
}

/** 取一个账号: 读数或取不到的原因写进共用缓存。 */
export async function loadOne(gw: string, id: string, fetch: (gw: string, id: string) => Promise<CloudAccountQuota>, _prev: QuotaEntry | undefined): Promise<QuotaEntry> {
  try {
    return saveEntry(gw, id, await fetch(gw, id));
  } catch (e) {
    return saveEntry(gw, id, null, reasonOf(e));
  }
}

/** 补齐过期的 (#1571): 每 CLOUD_QUOTA_BATCH_MAX 个一个请求, 一批一批来; run 取一批。 */
export async function sweepBatches(ids: readonly string[], run: (batch: string[]) => Promise<boolean>, alive: () => boolean): Promise<void> {
  for (let i = 0; alive() && i < ids.length; i += CLOUD_QUOTA_BATCH_MAX) await run(ids.slice(i, i + CLOUD_QUOTA_BATCH_MAX));
}

const stale = new Emitter<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * 额度失效 (#861, #1495): 发出消息或回合落定时调; 按协议 cloudQuotaSettleDelay 等 (至少 3 秒, 离上次读数满 10 分钟) 再通知在看的界面重取,
 * 这期间同一账号再失效只算一次, 不改存着的读数时刻, 满载时每账号每界面每小时最多取 6 次。
 */
export function invalidateQuota(gw: string, id: string, delay = cloudQuotaSettleDelay(readCache(gw)[id]?.at, Date.now())): void {
  if (!gw || !id) return;
  const key = quotaKey(gw, id);
  clearTimeout(timers.get(key));
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      stale.emit(key);
    }, delay),
  );
}

/** 订阅失效 (参数是 "网关/账号"); 返回退订。 */
export const onQuotaStale = (fn: (key: string) => void): (() => void) => stale.on(fn);
