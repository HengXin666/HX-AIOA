// 直连帧解析与断线错误 (从 conn.ts 拆出)
import { TXT_NOT_READY } from "./constants";
import type { AuthMethod, ProbeFrame } from "./types";

/** 因为没连上 / 断线而失败 (不是 Agent 拒绝): 调用方应稍后重试, 不要当成失败去打断重发 */
export class ConnLost extends Error {
  constructor() {
    super(TXT_NOT_READY);
  }
}
export const isConnLost = (e: unknown): boolean => e instanceof ConnLost;

// ACP AuthMethod 原样; 只是字符串时当 id
export function authMethods(v: unknown): AuthMethod[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((m): AuthMethod[] => {
    if (typeof m === "string") return [{ id: m, name: m }];
    if (!m || typeof m !== "object") return [];
    const o = m as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id : typeof o.methodId === "string" ? o.methodId : "";
    if (!id) return [];
    return [{ id, name: typeof o.name === "string" && o.name ? o.name : id, description: typeof o.description === "string" ? o.description : undefined }];
  });
}

export function parse(data: unknown): ProbeFrame[] {
  if (typeof data !== "string") return [];
  try {
    const v = JSON.parse(data) as ProbeFrame | ProbeFrame[];
    return Array.isArray(v) ? v : [v];
  } catch {
    return [];
  }
}
