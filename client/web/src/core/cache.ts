import { createElement, lazy, useCallback, useSyncExternalStore, type ComponentType } from "react";
import { CACHE_DB } from "./constants";

// IndexedDB 本地缓存: 首屏先读这里再带 ETag 校验; 一个库一张键值表, 键带账号 id, 退出登录整库清空
const STORE = "kv";
const VERSION = 1;
let db: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  db ??= new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    const req = indexedDB.open(CACHE_DB, VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return db;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T | undefined> {
  return open().then(
    (d) =>
      new Promise<T | undefined>((resolve) => {
        if (!d) return resolve(undefined);
        try {
          const tx = d.transaction(STORE, mode);
          const req = fn(tx.objectStore(STORE));
          tx.oncomplete = () => resolve(req ? (req.result as T) : undefined);
          tx.onerror = () => resolve(undefined);
          tx.onabort = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

export const cacheGet = <T>(key: string): Promise<T | undefined> => run<T>("readonly", (s) => s.get(key));
export const cachePut = (key: string, value: unknown): Promise<unknown> => run("readwrite", (s) => s.put(value, key));
export const cacheDel = (key: string): Promise<unknown> => run("readwrite", (s) => s.delete(key));
export const clearCache = (): Promise<unknown> => (mem.clear(), run("readwrite", (s) => s.clear()));

// 先给缓存再重验 (#738): 页面从 useCached 拿上次的值直接画, 挂载后照旧去取, 取到再换; 内存 + IndexedDB, 键带账号 id
// 切页, 切设置子页, 刷新后都不从 null 起, 不出 "空框再蹦内容"
const SWR = "swr:";
const mem = new Map<string, unknown>();
const subs = new Map<string, Set<() => void>>();
let scope = "";
const fullKey = (k: string) => `${SWR}${scope}:${k}`;
const notify = (k: string) => subs.get(k)?.forEach((f) => f());

export function remember(k: string, v: unknown): void {
  mem.set(k, v);
  notify(k);
  void cachePut(fullKey(k), v);
}

export const prefetch = <T>(k: string, load: () => Promise<T>): Promise<void> => load().then((v) => remember(k, v), () => undefined);

// 登录后先把这个账号存过的值整批读进内存, 首帧就有
export async function hydrateCache(uid: string): Promise<void> {
  if (scope !== uid) mem.clear();
  scope = uid;
  const d = await open();
  if (!d) return;
  const prefix = `${SWR}${uid}:`;
  await new Promise<void>((resolve) => {
    try {
      const req = d.transaction(STORE, "readonly").objectStore(STORE).openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve();
        const k = String(c.key).slice(prefix.length);
        if (!mem.has(k)) {
          mem.set(k, c.value);
          notify(k);
        }
        c.continue();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function useCached<T>(k: string, empty: T): [T, (v: T) => void] {
  const v = useSyncExternalStore(
    (fn) => {
      const s = subs.get(k) ?? new Set();
      subs.set(k, s);
      s.add(fn);
      return () => s.delete(fn);
    },
    () => mem.get(k),
  );
  const set = useCallback((x: T) => remember(k, x), [k]);
  return [v === undefined ? empty : (v as T), set];
}

// 懒加载的包登记在这里 (#738): 登录后空闲时 preloadAll 全部取回; 取回后直接渲染模块, 不再经 Suspense 挂起一帧
const loaders: (() => Promise<unknown>)[] = [];
export function lazyPreload<P extends object>(f: () => Promise<{ default: ComponentType<P> }>): ComponentType<P> & { preload: () => Promise<unknown> } {
  let mod: ComponentType<P> | undefined;
  let p: Promise<{ default: ComponentType<P> }> | undefined;
  const load = () => (p ??= f().then((m) => ((mod = m.default), m)));
  const Lazy = lazy(load) as unknown as ComponentType<P>;
  const C = (props: P) => createElement(mod ?? Lazy, props);
  loaders.push(load);
  return Object.assign(C, { preload: load });
}

export function preloadAll(): void {
  const run = () => loaders.forEach((l) => void l().catch(() => undefined));
  if ("requestIdleCallback" in window) requestIdleCallback(run);
  else setTimeout(run, 0);
}
