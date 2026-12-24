// 重连退避 (#1166): 1 → 30 秒指数退避, 再加 0–50% 随机抖动, 部署时全端不在同一秒挤回来
export const RETRY_BASE_MS = 1000;
export const RETRY_MAX_MS = 30_000;
export const RETRY_JITTER = 0.5;

/** 第 n 次 (从 1 起) 重连前等多久; rand 可注入, 单测用。 */
export function backoffMs(n, rand = Math.random, base = RETRY_BASE_MS, max = RETRY_MAX_MS) {
  const raw = Math.min(max, base * 2 ** Math.max(0, n - 1));
  return Math.round(raw * (1 + RETRY_JITTER * rand()));
}
