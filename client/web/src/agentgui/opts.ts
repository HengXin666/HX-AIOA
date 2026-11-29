import type { AgAgentOptions } from "@hx-aioa/protocol";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Emitter } from "../core/emitter";
import type { HostConn } from "./conn";
import type { SessionInfo } from "./types";

// 新会话页的模型 / 强度 / 权限选项: 探针按实例缓存最近一次 session/new 公布的配置, 没有就探一次 (首次可能要下载适配器)
const OPTS_TIMEOUT_MS = 180_000;
const cache = new Map<string, AgAgentOptions>();
const changed = new Emitter<void>();
const inflight = new Set<string>();
let version = 0;
function put(k: string, o: AgAgentOptions): void {
  cache.set(k, o);
  version++;
  changed.emit();
}

/** 选项缓存的版本号: 别的实例的模型读到后, 模型选择器跟着刷新 */
export const useOptsVersion = (): number => useSyncExternalStore((f) => changed.on(f), () => version);

/** 打开模型选择器时把其余实例的模型也读来 (探针有缓存就直接回; 同一实例同时只读一次, 失败不提示) */
export function prefetchOpts(conn: HostConn, host: string, insts: readonly string[]): void {
  for (const i of insts) {
    const k = `${host}/${i}`;
    if (cache.has(k) || inflight.has(k)) continue;
    inflight.add(k);
    void conn
      .hx<AgAgentOptions>("agent/options", { instance: i, refresh: false }, OPTS_TIMEOUT_MS)
      .then((r) => put(k, r))
      .catch(() => undefined)
      .finally(() => inflight.delete(k));
  }
}

export type AgentOpts = { info: SessionInfo | undefined; loading: boolean; err: string; refresh: () => void };

// 把选项包成 SessionInfo 的样子, options.ts 的 modelPicker / modePicker / thoughtPicker 直接能用
const asInfo = (o: AgAgentOptions | undefined): SessionInfo | undefined => (o ? ({ caps: { configOptions: o.configOptions }, modes: o.modes, models: o.models } as unknown as SessionInfo) : undefined);

export function cachedOpts(host: string, inst: string): SessionInfo | undefined {
  return asInfo(cache.get(`${host}/${inst}`));
}

export function useAgentOpts(conn: HostConn, host: string, inst: string | undefined, ready: boolean): AgentOpts {
  const k = `${host}/${inst ?? ""}`;
  const [, bump] = useState(0);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const load = useCallback(
    (refresh: boolean) => {
      if (!inst || !ready) return;
      setLoading(true);
      setErr("");
      conn
        .hx<AgAgentOptions>("agent/options", { instance: inst, refresh }, OPTS_TIMEOUT_MS)
        .then((r) => {
          put(k, r);
          bump((n) => n + 1);
        })
        .catch((e: Error) => setErr(e.message))
        .finally(() => setLoading(false));
    },
    [conn, inst, ready, k],
  );
  useEffect(() => {
    if (!cache.has(k)) load(false);
  }, [k, load]);
  return { info: asInfo(cache.get(k)), loading, err, refresh: () => load(true) };
}
