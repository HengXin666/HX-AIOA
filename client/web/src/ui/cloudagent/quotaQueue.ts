import type { CloudAccountQuota } from "@hx-aioa/protocol";
import { useEffect, useRef, useState } from "react";
import * as ca from "../../core/cloud-agent";
import { CA_QUOTA_ALL_MS, CA_QUOTA_CONCURRENCY, CA_QUOTA_POLL_MS } from "./constants";

// 额度按账号逐个取 (#187): 账号列表先出, 额度再按侧栏顺序两个两个补上, 不再一次打全部账号。
// 云端查一次额度要经该账号的代理打上游, 一次并发几十个既慢又容易被上游拒 (403)。
// 上次取到的放在 sessionStorage, 回到页面先显示旧值, 过期的才重取。
type Entry = { at: number; q: CloudAccountQuota | null };
const KEY = "aioa.cloudAgent.quota.";

function readCache(gw: string): Record<string, Entry> {
  try {
    return JSON.parse(sessionStorage.getItem(KEY + gw) ?? "{}") as Record<string, Entry>;
  } catch {
    return {};
  }
}

// 写一条: 先并上存着的, 侧栏与接入窗口 (#653) 各自写的不互相盖掉
function saveEntry(gw: string, id: string, q: CloudAccountQuota | null): Entry {
  const e = { at: Date.now(), q };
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

  const put = (id: string, q: CloudAccountQuota | null) => {
    const e = saveEntry(gw, id, q);
    setCache((m) => ({ ...m, [id]: e }));
  };

  const fetchOne = async (id: string): Promise<void> => {
    if (!gw || !id || inflight.current.has(id)) return;
    inflight.current.add(id);
    try {
      put(id, await ca.caAccountQuota(gw, id));
    } catch {
      put(id, null);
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
  return { quotas, refresh: (id: string) => void fetchOne(id) };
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
    try {
      q = await ca.caAccountQuota(k.gw, k.id);
    } catch {
      q = null;
    } finally {
      inflight.current.delete(key);
    }
    const e = saveEntry(k.gw, k.id, q);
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
