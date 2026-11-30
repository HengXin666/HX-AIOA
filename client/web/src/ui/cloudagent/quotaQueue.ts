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

export function useQuotaQueue(gw: string, order: string[], picked: string, visible: boolean) {
  const [cache, setCache] = useState<Record<string, Entry>>(() => readCache(gw));
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const orderRef = useRef(order);
  orderRef.current = order;
  const inflight = useRef(new Set<string>());

  const put = (id: string, q: CloudAccountQuota | null) =>
    setCache((m) => {
      const next = { ...m, [id]: { at: Date.now(), q } };
      sessionStorage.setItem(KEY + gw, JSON.stringify(next));
      return next;
    });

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
