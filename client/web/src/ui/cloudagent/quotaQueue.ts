import { CLOUD_QUOTA_BATCH_MAX, cloudQuotaDue, type CloudAccountQuota } from "@hx-aioa/protocol";
import { useEffect, useRef, useState } from "react";
import * as ca from "../../core/cloud-agent";
import { CA_QUOTA_POLL_MS } from "./constants";
import { onQuotaStale, quotaKey, readCache, reasonOf, saveEntry, type QuotaEntry } from "./quotaBus";

export { cleanQuotaCache, quotaWhy } from "./quotaBus";

// 额度按账号逐个取 (#187): 账号列表先出, 额度再按侧栏顺序两个两个补上, 不再一次打全部账号。
// 云端查一次额度要经该账号的代理打上游, 一次并发几十个既慢又容易被上游拒 (403)。
// 何时重取 (#861): 在看的账号每 CA_QUOTA_POLL_MS, 其余按协议 cloudQuotaDue; 发出与落定后经 quotaBus 失效重取; 页面在后台不取。
type Entry = QuotaEntry;
const shown = () => typeof document === "undefined" || document.visibilityState === "visible";

/** 隔 ms 跑一次, 页面在后台时跳过, 回到前台马上补一次。 */
function useTicker(on: boolean, ms: number, run: () => void, deps: unknown[]): void {
  useEffect(() => {
    if (!on) return;
    const tick = () => {
      if (shown()) run();
    };
    const t = setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, ms, ...deps]);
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

  // 按侧栏顺序补齐过期的 (#1571): 每 CLOUD_QUOTA_BATCH_MAX 个一个请求, 一批一批来; 服务端同时最多 CLOUD_QUOTA_BATCH_CONCURRENCY 个打网关, 同原来
  const sweep = async (alive: () => boolean) => {
    const stale = orderRef.current.filter((id) => cloudQuotaDue(cacheRef.current[id]?.at, Date.now(), false));
    for (let i = 0; alive() && i < stale.length; i += CLOUD_QUOTA_BATCH_MAX) await fetchBatch(stale.slice(i, i + CLOUD_QUOTA_BATCH_MAX));
  };
  const fetchBatch = async (ids: string[]): Promise<void> => {
    const todo = ids.filter((id) => gw && id && !inflight.current.has(id));
    if (!todo.length) return;
    for (const id of todo) inflight.current.add(id);
    try {
      const got = await ca.caAccountQuotas(gw, todo);
      for (const id of todo) {
        const r = got.get(id);
        if (r instanceof Error || !r) put(id, null, reasonOf(r ?? new Error()));
        else put(id, r);
      }
    } catch (e) {
      for (const id of todo) put(id, null, reasonOf(e));
    } finally {
      for (const id of todo) inflight.current.delete(id);
    }
  };

  useEffect(() => {
    const c = readCache(gw);
    setCache(c);
    cacheRef.current = c;
  }, [gw]);

  const ready = order.length > 0;
  const live = useRef(true);
  useEffect(() => {
    if (!gw || !ready || !visible) return;
    live.current = true;
    void sweep(() => live.current);
    return () => {
      live.current = false;
    };
  }, [gw, ready, visible]);
  useTicker(Boolean(gw && ready && visible), CA_QUOTA_POLL_MS, () => void sweep(() => live.current), [gw]);

  // 选中的账号: 马上取一次, 之后每 CA_QUOTA_POLL_MS
  useEffect(() => {
    if (gw && picked && visible) void fetchOne(picked);
  }, [gw, picked, visible]);
  useTicker(Boolean(gw && picked && visible), CA_QUOTA_POLL_MS, () => void fetchOne(picked), [gw, picked]);

  // 失效 (#861): 发出或落定的是本接入列表里的账号就重取
  useEffect(() => {
    if (!gw || !visible) return;
    return onQuotaStale((key) => {
      const id = orderRef.current.find((x) => quotaKey(gw, x) === key) ?? (quotaKey(gw, picked) === key ? picked : "");
      if (id) void fetchOne(id);
    });
  }, [gw, picked, visible]);

  const quotas: Record<string, CloudAccountQuota | null> = Object.fromEntries(Object.entries(cache).map(([k, v]) => [k, v.q]));
  const whys: Record<string, string | undefined> = Object.fromEntries(Object.entries(cache).map(([k, v]) => [k, v.why]));
  return { quotas, whys, refresh: (id: string) => void fetchOne(id) };
}

export type QuotaKey = { gw: string; id: string };
const keyOf = (k: QuotaKey) => quotaKey(k.gw, k.id);

/**
 * 群里接入窗口 (#653, 切点 ui.connect.quota) 与右栏 (ui.chat.rail.agent.quota): 跨网关的一批账号, 同侧栏一样按账号逐个取 (caAccountQuota), 共用缓存与并发上限;
 * 结果按 "网关/账号" 给, undefined 是还在读, null 是取不到。picked 与 watch (右栏我接入的那几个) 算在看: 每 CA_QUOTA_POLL_MS 刷一次, 其余按协议 cloudQuotaDue 补; 失效时重取。
 */
export function useAccountQuotas(keys: readonly QuotaKey[], picked?: QuotaKey, watch = false): Record<string, CloudAccountQuota | null | undefined> {
  const sig = keys.map(keyOf).join("|");
  const [cache, setCache] = useState<Record<string, Entry>>({});
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const inflight = useRef(new Set<string>());
  // 取到的结果按组件是否还在写回, 不按发起它的那次 effect: effect 重跑 (StrictMode, 账号列表变了) 时同一个账号还在路上, 新的一轮不再重发
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const fetchOne = async (k: QuotaKey): Promise<void> => {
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
  const on = useRef(true);
  // 补齐过期的 (#1571): 按网关分组, 每 CLOUD_QUOTA_BATCH_MAX 个一个请求, 一批一批来 (服务端同时最多 CLOUD_QUOTA_BATCH_CONCURRENCY 个打网关)
  const fetchBatch = async (gw: string, ids: string[]): Promise<void> => {
    const todo = ids.filter((id) => !inflight.current.has(quotaKey(gw, id)));
    if (!todo.length) return;
    for (const id of todo) inflight.current.add(quotaKey(gw, id));
    let got: Map<string, CloudAccountQuota | Error> | null = null;
    let all: string | undefined;
    try {
      got = await ca.caAccountQuotas(gw, todo);
    } catch (err) {
      all = reasonOf(err);
    } finally {
      for (const id of todo) inflight.current.delete(quotaKey(gw, id));
    }
    const next: Record<string, Entry> = {};
    for (const id of todo) {
      const r = got?.get(id);
      const e = r && !(r instanceof Error) ? saveEntry(gw, id, r) : saveEntry(gw, id, null, all ?? reasonOf(r ?? new Error()));
      next[keyOf({ gw, id })] = e;
    }
    if (mounted.current) setCache((m) => ({ ...m, ...next }));
  };
  const sweep = async () => {
    const stale = keysRef.current.filter((k) => cloudQuotaDue(cacheRef.current[keyOf(k)]?.at, Date.now(), watch));
    const byGw = new Map<string, string[]>();
    for (const k of stale) byGw.set(k.gw, [...(byGw.get(k.gw) ?? []), k.id]);
    for (const [gw, ids] of byGw) for (let i = 0; on.current && i < ids.length; i += CLOUD_QUOTA_BATCH_MAX) await fetchBatch(gw, ids.slice(i, i + CLOUD_QUOTA_BATCH_MAX));
  };
  useEffect(() => {
    on.current = true;
    const stored = Object.fromEntries(keys.flatMap((k) => (readCache(k.gw)[k.id] ? [[keyOf(k), readCache(k.gw)[k.id]!]] : [])));
    setCache((m) => ({ ...stored, ...m }));
    cacheRef.current = { ...stored, ...cacheRef.current };
    void sweep();
    return () => {
      on.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  useTicker(keys.length > 0, CA_QUOTA_POLL_MS, () => void sweep(), [sig, watch]);
  const pk = picked ? keyOf(picked) : "";
  useEffect(() => {
    if (picked && cloudQuotaDue(cacheRef.current[pk]?.at ?? readCache(picked.gw)[picked.id]?.at, Date.now(), true)) void fetchOne(picked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pk]);
  useTicker(Boolean(picked), CA_QUOTA_POLL_MS, () => picked && void fetchOne(picked), [pk]);
  // 失效 (#861): 是这批里的账号就重取
  useEffect(
    () =>
      onQuotaStale((key) => {
        const k = [...keysRef.current, ...(picked ? [picked] : [])].find((x) => keyOf(x) === key);
        if (k && shown()) void fetchOne(k);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pk],
  );
  return Object.fromEntries(keys.map((k) => [keyOf(k), cache[keyOf(k)]?.q]));
}
