import { useCallback, useEffect, useState } from "react";
import { STORAGE_AG_QUEUE, STEER_TIMEOUT_MS } from "./constants";
import type { HostConn } from "./conn";
import type { ContentBlock, SessionInfo } from "./types";

// 运行中发的消息 (对齐 t3code 的排队 / steer):
// - 按 主机/会话 存在本机, 切会话或刷新不丢
// - "插话": Agent 在 initialize 里声明 _meta.steering.supported 时走 ACP 扩展 _session/steering, 不打断这一轮直接注入;
//   不支持时退回 "打断这一轮, 它排第一个先发"
export const STEER_METHOD = "_session/steering";
type Store = Record<string, ContentBlock[][]>;

function load(): Store {
  try {
    return (JSON.parse(localStorage.getItem(STORAGE_AG_QUEUE) ?? "{}") as Store) ?? {};
  } catch {
    return {};
  }
}
function save(k: string, q: ContentBlock[][]): void {
  const all = load();
  if (q.length) all[k] = q;
  else delete all[k];
  try {
    localStorage.setItem(STORAGE_AG_QUEUE, JSON.stringify(all));
  } catch {
    // 带大图时可能超出本机存储: 只是刷新会丢, 不影响排队本身
  }
}

export function useQueue(host: string, sid: string): [ContentBlock[][], (fn: (q: ContentBlock[][]) => ContentBlock[][]) => void] {
  const k = `${host}/${sid}`;
  const [q, setQ] = useState<ContentBlock[][]>(() => load()[k] ?? []);
  useEffect(() => setQ(load()[k] ?? []), [k]);
  const update = useCallback(
    (fn: (q: ContentBlock[][]) => ContentBlock[][]) =>
      setQ((cur) => {
        const next = fn(cur);
        save(k, next);
        return next;
      }),
    [k],
  );
  return [q, update];
}

/** 这个会话的 Agent 支不支持不打断地插话 (探针把 initialize 的 _meta.steering 记进 caps.steering) */
export const canSteer = (info: SessionInfo | undefined): boolean => (info?.caps as { steering?: boolean } | undefined)?.steering === true;

export type SteerResult = "injected" | "prompt" | "fallback";
/** 插话: injected = 已注入这一轮; prompt = 这一轮刚好结束, 按普通消息发; fallback = 不支持或失败, 改用打断重发 */
export async function steerInto(conn: HostConn, sid: string, info: SessionInfo | undefined, prompt: ContentBlock[]): Promise<SteerResult> {
  if (!canSteer(info)) return "fallback";
  try {
    const r = await conn.acpRequest<{ outcome?: string }>(sid, STEER_METHOD, { sessionId: sid, prompt }, STEER_TIMEOUT_MS);
    return r?.outcome === "injected" ? "injected" : r?.outcome === "promptRequired" ? "prompt" : "fallback";
  } catch {
    return "fallback";
  }
}

export const textOf = (b: ContentBlock[]): string =>
  b
    .map((x) => (x.type === "text" ? x.text : x.type === "image" ? "[图片]" : x.type === "resource_link" ? `@${x.name}` : ""))
    .join(" ")
    .trim();
