import { parseCloudAgentStreamEvent, type CloudAgentStreamEvent, type CloudMediaAt } from "@hx-aioa/protocol";
import { useEffect, useRef, useState } from "react";
import { useVisible } from "../../app/hooks";
import * as ca from "../../core/cloud-agent";

// 直连远端事件流 (#187): 页面开着时客户端拿这个账号自己接入的令牌连 <base>/api/v1/events, 不经 Hub;
// 连不上 (远端没开跨域, 令牌失效, 网络) 时 state 为 off, 对话退回等 Hub 推的 ca_reply 帧取 reply (#1169); off 后仍每 60 秒慢重试, 页面重新可见立即重连
export type StreamState = "connecting" | "live" | "off";
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 30_000;
// 连续失败这么多次就显示为不可用, 改成慢重试
const GIVE_UP = 3;
const SLOW_RETRY_MS = 60_000;

/** 读 SSE: 记下最后一个 id: 行 (重连时带 Last-Event-ID 续传), data: 行解析成事件 (附件经 where 这条接入的 Hub 代理)。 */
async function read(res: Response, where: CloudMediaAt, on: (e: CloudAgentStreamEvent) => void, onId: (id: string) => void, signal: AbortSignal) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (!signal.aborted) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("id:")) {
        const id = line.slice(3).trim();
        if (id) onId(id);
        continue;
      }
      if (!line.startsWith("data:")) continue;
      const e = parseCloudAgentStreamEvent(line.slice(5).trim(), where);
      if (e) on(e);
    }
  }
}

export function useCloudStream(gateway: string, on: (e: CloudAgentStreamEvent) => void): StreamState {
  const visible = useVisible();
  const [state, setState] = useState<StreamState>("connecting");
  const cb = useRef(on);
  cb.current = on;
  // 同一接入的续传点跨重连保留, 换接入清掉
  const last = useRef({ gateway, id: "" });
  if (last.current.gateway !== gateway) last.current = { gateway, id: "" };
  useEffect(() => {
    if (!gateway || !visible) return;
    const abort = new AbortController();
    let fails = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      if (fails < GIVE_UP) setState("connecting");
      try {
        const d = await ca.caDirect(gateway);
        const headers: Record<string, string> = { Authorization: `Bearer ${d.token}`, Accept: "text/event-stream" };
        if (last.current.id) headers["Last-Event-ID"] = last.current.id;
        const res = await fetch(d.events, { headers, signal: abort.signal });
        // 管理密钥换过 (#1737 缓存的那把失效): 丢掉重取, 下一轮用新的
        if (res.status === 401) await ca.caDirect(gateway, true).catch(() => undefined);
        if (!res.ok || !res.body) throw new Error(String(res.status));
        fails = 0;
        setState("live");
        await read(res, { gateway, base: d.base }, (e) => cb.current(e), (id) => (last.current.id = id), abort.signal);
      } catch {
        fails++;
      }
      if (abort.signal.aborted) return;
      if (fails >= GIVE_UP) setState("off");
      else setState("connecting");
      timer = setTimeout(() => void run(), fails >= GIVE_UP ? SLOW_RETRY_MS : Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** fails));
    };
    void run();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [gateway, visible]);
  return state;
}
