import { CLOUD_QUOTA_SETTLE_MS, type CloudAccountQuota } from "@hx-aioa/protocol";
import { Emitter } from "../../core/emitter";

// 额度的共用缓存与失效 (#187 #861): 插件侧栏, 接入窗口, 群右栏都读写这一份 (sessionStorage, 回到页面先显示旧值)
export type QuotaEntry = { at: number; q: CloudAccountQuota | null };
const KEY = "aioa.cloudAgent.quota.";
export const quotaKey = (gw: string, id: string) => `${gw}/${id}`;

export function readCache(gw: string): Record<string, QuotaEntry> {
  try {
    return JSON.parse(sessionStorage.getItem(KEY + gw) ?? "{}") as Record<string, QuotaEntry>;
  } catch {
    return {};
  }
}

function write(gw: string, all: Record<string, QuotaEntry>): void {
  try {
    sessionStorage.setItem(KEY + gw, JSON.stringify(all));
  } catch {
    // 存不下只影响回到页面时的旧值
  }
}

// 写一条: 先并上存着的, 各处写的不互相盖掉
export function saveEntry(gw: string, id: string, q: CloudAccountQuota | null): QuotaEntry {
  const e = { at: Date.now(), q };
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
