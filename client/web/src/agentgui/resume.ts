// 已结束的会话 (探针重启后全部记为 closed, 或进程退出) 直接发 prompt 会被探针拒绝: 先 session/resume 再发
import { CREATE_TIMEOUT_MS } from "./constants";
import type { ContentBlock, SessionState } from "./types";

export const RESUME_METHOD = "session/resume";
export const TXT_RESUMING = "会话已结束, 正在恢复后发送";

type Conn = {
  hx<T>(m: string, p?: object, timeout?: number): Promise<T>;
  acpRequest<T>(sid: string, method: string, params: Record<string, unknown>): Promise<T>;
};

// 没在跑的状态: closed (留档或探针重启) 与 error (进程退出, 适配器报错)
export const needsResume = (state: SessionState | undefined): boolean => state === "closed" || state === "error";

// 正在恢复的会话: 同一会话并发发送只恢复一次
const pending = new Map<string, Promise<unknown>>();

export function ensureLive(c: Conn, sid: string, state: SessionState | undefined, onResume?: () => void): Promise<unknown> {
  if (!needsResume(state)) return Promise.resolve();
  const cur = pending.get(sid);
  if (cur) return cur;
  onResume?.();
  const p = c.hx(RESUME_METHOD, { sid }, CREATE_TIMEOUT_MS).finally(() => pending.delete(sid));
  pending.set(sid, p);
  return p;
}

export async function sendPrompt(c: Conn, sid: string, state: SessionState | undefined, prompt: ContentBlock[], onResume?: () => void): Promise<unknown> {
  await ensureLive(c, sid, state, onResume);
  return c.acpRequest(sid, "session/prompt", { prompt });
}
