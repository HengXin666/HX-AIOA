import type { AgAgentOptions } from "@hx-aioa/protocol";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Emitter } from "../core/emitter";
import type { HostConn } from "./conn";
import { modelPicker } from "./options";
import { EMPTY_VIEW } from "./reduce";
import type { SessionInfo } from "./types";

// 新会话页与模型选择器的模型 / 强度 / 权限选项: 探针按实例缓存最近一次 session/new 公布的配置, 没有就探一次 (首次可能要下载适配器)
// 每个实例的读取状态 (读取中 / 失败原因) 也记在这里, 选择器与连接状态面板据此说清楚, 不再静默显示 "默认模型"
const OPTS_TIMEOUT_MS = 180_000;
const cache = new Map<string, AgAgentOptions>();
const status = new Map<string, { loading: boolean; err: string }>();
const changed = new Emitter<void>();
let version = 0;
const bumpAll = () => {
  version++;
  changed.emit();
};
function put(k: string, o: AgAgentOptions): void {
  cache.set(k, o);
  status.set(k, { loading: false, err: "" });
  bumpAll();
}
const keyOf = (host: string, inst: string) => `${host}/${inst}`;

/** 选项缓存的版本号: 任一实例读到 / 读失败后, 选择器与状态面板跟着刷新 */
export const useOptsVersion = (): number => useSyncExternalStore((f) => changed.on(f), () => version);

export type OptsState = { loading: boolean; err: string; models: number };
/** 某个实例的选项读取情况 (models = 读到的模型数, 0 = 还没读到或 Agent 没公布) */
export function optsState(host: string, inst: string): OptsState {
  const k = keyOf(host, inst);
  const s = status.get(k) ?? { loading: false, err: "" };
  const o = cache.get(k);
  const n = modelPicker(EMPTY_VIEW, asInfo(o))?.choices.length ?? 0;
  return { ...s, models: n };
}

function load(conn: HostConn, host: string, inst: string, refresh: boolean): Promise<void> {
  const k = keyOf(host, inst);
  if (status.get(k)?.loading) return Promise.resolve();
  status.set(k, { loading: true, err: "" });
  bumpAll();
  return conn
    .hx<AgAgentOptions>("agent/options", { instance: inst, refresh }, OPTS_TIMEOUT_MS)
    .then((r) => put(k, r))
    .catch((e: Error) => {
      status.set(k, { loading: false, err: e.message || "读取失败" });
      bumpAll();
    });
}

/** 把各实例的模型都读来 (探针有缓存就直接回; 同一实例同时只读一次); 失败原因记在 optsState 里 */
export function prefetchOpts(conn: HostConn, host: string, insts: readonly string[]): void {
  for (const i of insts) if (!cache.has(keyOf(host, i)) && !status.get(keyOf(host, i))?.err) void load(conn, host, i, false);
}

/** 重新读某个实例 (失败后重试, 或 Agent 新加了模型) */
export const reloadOpts = (conn: HostConn, host: string, inst: string): Promise<void> => load(conn, host, inst, true);

export type AgentOpts = { info: SessionInfo | undefined; loading: boolean; err: string; refresh: () => void };

// 把选项包成 SessionInfo 的样子, options.ts 的 modelPicker / modePicker / thoughtPicker 直接能用
const asInfo = (o: AgAgentOptions | undefined): SessionInfo | undefined => (o ? ({ caps: { configOptions: o.configOptions }, modes: o.modes, models: o.models } as unknown as SessionInfo) : undefined);

export function cachedOpts(host: string, inst: string): SessionInfo | undefined {
  return asInfo(cache.get(keyOf(host, inst)));
}

export function useAgentOpts(conn: HostConn, host: string, inst: string | undefined, ready: boolean): AgentOpts {
  useOptsVersion();
  const k = keyOf(host, inst ?? "");
  const [, setTick] = useState(0);
  const refresh = useCallback(() => {
    if (inst && ready) void load(conn, host, inst, true).then(() => setTick((n) => n + 1));
  }, [conn, host, inst, ready]);
  useEffect(() => {
    if (inst && ready && !cache.has(k) && !status.get(k)?.loading) void load(conn, host, inst, false);
  }, [conn, host, inst, ready, k]);
  const s = status.get(k);
  return { info: asInfo(cache.get(k)), loading: Boolean(s?.loading), err: s?.err ?? "", refresh };
}
