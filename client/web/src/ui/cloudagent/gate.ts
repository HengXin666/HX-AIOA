// 云 Agent 页打 Hub 的重取合流: 每次重取都算一次 Worker 请求 + DO 请求 (#390)
import { useRef } from "react";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

/** 同一时刻最多一次在取, 两次开始至少隔 gapMs; 等着的调用合成下一次, 都拿它的结果。 */
export function gated<T>(gapMs: number, run: () => Promise<T>, now: () => number = Date.now): () => Promise<T> {
  let last = -Infinity;
  let busy: Promise<unknown> = Promise.resolve();
  let next: Promise<T> | null = null;
  return () => {
    if (next) return next;
    const p = busy
      .then(() => sleep(last + gapMs - now()))
      .then(() => {
        next = null;
        last = now();
        const r = run();
        busy = r.catch(() => undefined);
        return r;
      });
    next = p;
    return p;
  };
}

/** 组件里用: fn 每次渲染换新也调最新的那个; key 换了 (换会话) 重新计间隔。 */
export function useGated<T>(fn: () => Promise<T>, gapMs: number, key: string): () => Promise<T> {
  const latest = useRef(fn);
  latest.current = fn;
  const g = useRef<{ key: string; call: () => Promise<T> } | null>(null);
  if (g.current?.key !== key) g.current = { key, call: gated(gapMs, () => latest.current()) };
  return g.current.call;
}
