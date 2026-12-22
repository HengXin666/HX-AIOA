import { HEADER_RETRY_AFTER } from "./constants";

const MINUTE = 60_000;

/** 限速是按自然分钟计的 (Registry.allow), 429 带上到下一分钟还有几秒 (#718 验收: 超限 429 带 Retry-After)。 */
export function rateLimited(res: Response, now = Date.now()): Response {
  res.headers.set(HEADER_RETRY_AFTER, String(Math.max(1, Math.ceil((MINUTE - (now % MINUTE)) / 1000))));
  return res;
}
