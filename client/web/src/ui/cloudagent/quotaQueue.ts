import { cloudQuotaOf, type CloudAccountQuota } from "@hx-aioa/protocol";
import { useEffect, useRef, useState } from "react";
import * as ca from "../../core/cloud-agent";
import { CA_QUOTA_ALL_MS, CA_QUOTA_CONCURRENCY, CA_QUOTA_POLL_MS } from "./constants";

// 额度按账号逐个取 (#187): 账号列表先出, 额度再按侧栏顺序两个两个补上, 不再一次打全部账号。
// 云端查一次额度要经该账号的代理打上游, 一次并发几十个既慢又容易被上游拒 (403)。
// 上次取到的放在 sessionStorage, 回到页面先显示旧值, 过期的才重取。
// why: 取不到 (q 为 null) 时的原因, 如超时或网关回错, 界面放在 "额度暂时取不到" 的提示里
type Entry = { at: number; q: CloudAccountQuota | null; why?: string };
const KEY = "aioa.cloudAgent.quota.";
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 缓存读回来先整理 (p12): 旧版本或别处写坏的条目 (null, 没有 at, q 是怪形状) 丢掉或整理, 渲染不再读到 undefined。 */
export function cleanQuotaCache(raw: unknown): Record<string, Entry> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, Entry> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== "object" || v === null) continue;
    const e = v as Record<string, unknown>;
    if (typeof e.at !== "number" || !Number.isFinite(e.at)) continue;
    out[id] = { at: e.at, q: cloudQuotaOf(e.q), ...(typeof e.why === "string" && e.why ? { why: e.why } : {}) };
  }
  return out;
}

function readCache(gw: string): Record<string, Entry> {
  try {
    return cleanQuotaCache(JSON.parse(sessionStorage.getItem(KEY + gw) ?? "{}"));
  } catch {
    return {};
  }
}

/** 某个账号上次取不到的原因 (群右栏的悬停提示用); 取到了或还没取过是 undefined */
export const quotaWhy = (gw: string, id: string): string | undefined => readCache(gw)[id]?.why;

// 写一条: 先并上存着的, 侧栏与接入窗口 (#653) 各自写的不互相盖掉
function saveEntry(gw: string, id: string, q: CloudAccountQuota | null, why?: string): Entry {
  const e: Entry = { at: Date.now(), q, ...(q === null && why ? { why } : {}) };
  sessionStorage.setItem(KEY + gw, JSON.stringify({ ...readCache(gw), [id]: e }));
  return e;
}

export function useQuotaQueue(gw: string, order: string[], picked: string, visible: boolean) {
  const [cache, setCache] = useState<Record<string, Entry>>(() => readCache(gw));
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const orderRef = useRef(order);
  orderRef.current = order;
  const inflight = useRef(new Set<string>());

  const put = (id: string, q: CloudAccountQuota | null, why?: string) => {
    const e = saveEntry(gw, id, q, why);
    setCache((m) => ({ ...m, [id]: e }));
  };

  const fetchOne = async (id: string): Promise<void> => {
    if (!gw || !id || inflight.current.has(id)) return;
    inflight.current.add(id);
    try {
      put(id, await ca.caAccountQuota(gw, id));
    } catch (e) {
      put(id, null, reasonOf(e));
    } finally {
      inflight.current.delete(id);
    }
  };

  // 按侧栏顺序补齐过期的, 同时最多 CA_QUOTA_CONCURRENCY 个
  const sweep = async (alive: () => boolean) => {
    const stale = orderRef.current.filter((id) => Date.now() - (cacheRef.current[id]?.at ?? 0) > CA_QUOTA_ALL_MS);
    let i = 0;
    const worker = async () => {
      while (alive() && i < stale.length) await fetchOne(stale[i++]!);
    };
    await Promise.all(Array.from({ length: CA_QUOTA_CONCURRENCY }, worker));
  };

  useEffect(() => {
    const c = readCache(gw);
    setCache(c);
    cacheRef.current = c;
  }, [gw]);

  const ready = order.length > 0;
  useEffect(() => {
    if (!gw || !ready || !visible) return;
    let on = true;
    void sweep(() => on);
    const t = setInterval(() => void sweep(() => on), CA_QUOTA_ALL_MS);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [gw, ready, visible]);

  // 选中的账号: 马上取一次, 之后每分钟
  useEffect(() => {
    if (!gw || !picked || !visible) return;
    void fetchOne(picked);
    const t = setInterval(() => void fetchOne(picked), CA_QUOTA_POLL_MS);
    return () => clearInterval(t);
  }, [gw, picked, visible]);

  const quotas: Record<string, CloudAccountQuota | null> = Object.fromEntries(Object.entries(cache).map(([k, v]) => [k, v.q]));
  const whys: Record<string, string | undefined> = Object.fromEntries(Object.entries(cache).map(([k, v]) => [k, v.why]));
  return { quotas, whys, refresh: (id: string) => void fetchOne(id) };
}

export type QuotaKey = { gw: string; id: string };
const keyOf = (k: QuotaKey) => `${k.gw}/${k.id}`;

/**
 * 群里接入窗口 (#653, 切点 ui.connect.quota): 跨网关的一批账号, 同侧栏一样按账号逐个取 (caAccountQuota), 共用 sessionStorage 缓存与并发上限;
 * 结果按 "网关/账号" 给, undefined 是还在读, null 是取不到。picked 先取, 之后每 CA_QUOTA_POLL_MS 刷一次。
 */
export function useAccountQuotas(keys: readonly QuotaKey[], picked?: QuotaKey): Record<string, CloudAccountQuota | null | undefined> {
  const sig = keys.map(keyOf).join("|");
  const [cache, setCache] = useState<Record<string, Entry>>({});
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const inflight = useRef(new Set<string>());
  // 取到的结果按组件是否还在写回, 不按发起它的那次 effect: effect 重跑 (StrictMode, 账号列表变了) 时同一个账号还在路上, 新的一轮不再重发
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const fetchOne = async (k: QuotaKey, _alive: () => boolean): Promise<void> => {
    const key = keyOf(k);
    if (inflight.current.has(key)) return;
    inflight.current.add(key);
    let q: CloudAccountQuota | null = null;
    let why: string | undefined;
    try {
      q = await ca.caAccountQuota(k.gw, k.id);
    } catch (err) {
      q = null;
      why = reasonOf(err);
    } finally {
      inflight.current.delete(key);
    }
    const e = saveEntry(k.gw, k.id, q, why);
    if (mounted.current) setCache((m) => ({ ...m, [key]: e }));
  };
  useEffect(() => {
    let on = true;
    const alive = () => on;
    const stored = Object.fromEntries(keys.flatMap((k) => (readCache(k.gw)[k.id] ? [[keyOf(k), readCache(k.gw)[k.id]!]] : [])));
    setCache((m) => ({ ...stored, ...m }));
    cacheRef.current = { ...stored, ...cacheRef.current };
    const sweep = async () => {
      const stale = keys.filter((k) => Date.now() - (cacheRef.current[keyOf(k)]?.at ?? 0) > CA_QUOTA_ALL_MS);
      let i = 0;
      const worker = async () => {
        while (on && i < stale.length) await fetchOne(stale[i++]!, alive);
      };
      await Promise.all(Array.from({ length: CA_QUOTA_CONCURRENCY }, worker));
    };
    void sweep();
    const t = setInterval(() => void sweep(), CA_QUOTA_ALL_MS);
    return () => {
      on = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  const pk = picked ? keyOf(picked) : "";
  useEffect(() => {
    if (!picked) return;
    let on = true;
    const alive = () => on;
    if (Date.now() - (cacheRef.current[pk]?.at ?? readCache(picked.gw)[picked.id]?.at ?? 0) > CA_QUOTA_POLL_MS) void fetchOne(picked, alive);
    const t = setInterval(() => void fetchOne(picked, alive), CA_QUOTA_POLL_MS);
    return () => {
      on = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pk]);
  return Object.fromEntries(keys.map((k) => [keyOf(k), cache[keyOf(k)]?.q]));
}
