import { CLOUD_QUOTA_SETTLE_MS, cloudQuotaOf, type CloudAccountQuota } from "@hx-aioa/protocol";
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

const stale = new Emitter<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * 额度失效 (#861): 发出消息, 回合开始或落定时调; 存着的旧值留着显示但记成过期 (at = 0), CLOUD_QUOTA_SETTLE_MS 后通知在看的界面重取,
 * 这期间同一账号再失效只算一次。不在看的界面下次轮到时按过期补。
 */
export function invalidateQuota(gw: string, id: string, delay = CLOUD_QUOTA_SETTLE_MS): void {
  if (!gw || !id) return;
  const old = readCache(gw)[id];
  if (old) write(gw, { ...readCache(gw), [id]: { ...old, at: 0 } });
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
