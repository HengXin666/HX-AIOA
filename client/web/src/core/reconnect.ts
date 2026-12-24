import { HEARTBEAT_MS } from "./constants";

// 重连抖动 (#1166): 等待时间再加 0–50% 随机, 部署时各端不在同一秒挤回来
export const RECONNECT_JITTER = 0.5;

export function withJitter(ms: number, rand: () => number = Math.random): number {
  return Math.round(ms * (1 + RECONNECT_JITTER * rand()));
}

/** 半死判定 (#1166): 发出的 ping 之后一个心跳周期内没收到任何帧 (含 pong); 没在等回音时不算。 */
export function pongLate(pingAt: number, heardAt: number, now: number, waitMs = HEARTBEAT_MS): boolean {
  return pingAt > 0 && heardAt < pingAt && now - pingAt > waitMs;
}
