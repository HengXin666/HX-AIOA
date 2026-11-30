import { parseCloudAgentStreamEvent, type CloudAgentStreamEvent } from "@hx-aioa/protocol";
import { useEffect, useRef, useState } from "react";
import { useVisible } from "../../app/hooks";
import * as ca from "../../core/cloud-agent";

// 直连远端事件流 (#187): 页面开着时客户端拿这个账号自己接入的令牌连 <base>/api/v1/events, 不经 Hub;
// 连不上 (远端没开跨域, 令牌失效, 网络) 时 state 为 off, 对话退回按 3 秒取 reply
export type StreamState = "connecting" | "live" | "off";
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 30_000;
// 连续失败这么多次就当直连不可用, 不再重试 (换接入或刷新页面会重来)
const GIVE_UP = 3;

async function read(res: Response, on: (e: CloudAgentStreamEvent) => void, signal: AbortSignal) {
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
      if (!line.startsWith("data:")) continue;
      const e = parseCloudAgentStreamEvent(line.slice(5).trim());
      if (e) on(e);
    }
  }
}

export function useCloudStream(gateway: string, on: (e: CloudAgentStreamEvent) => void): StreamState {
  const visible = useVisible();
  const [state, setState] = useState<StreamState>("connecting");
  const cb = useRef(on);
  cb.current = on;
  useEffect(() => {
    if (!gateway || !visible) return;
    const abort = new AbortController();
    let fails = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      setState("connecting");
      try {
        const d = await ca.caDirect(gateway);
        const res = await fetch(d.events, { headers: { Authorization: `Bearer ${d.token}`, Accept: "text/event-stream" }, signal: abort.signal });
        if (!res.ok || !res.body) throw new Error(String(res.status));
        fails = 0;
        setState("live");
        await read(res, (e) => cb.current(e), abort.signal);
      } catch {
        fails++;
      }
      if (abort.signal.aborted) return;
      if (fails >= GIVE_UP) return setState("off");
      setState("connecting");
      timer = setTimeout(() => void run(), Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** fails));
    };
    void run();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [gateway, visible]);
  return state;
}
