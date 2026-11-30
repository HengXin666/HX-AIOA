import type { HostFrame, MetricFrame, OfferFrame, ProbeUpdateStatusFrame } from "@hx-aioa/protocol";
import type { Core } from "./core";
import { isProbe } from "./metrics";
import { type Attachment, sendFrame } from "./sockets";

export type ProbeFrame = OfferFrame | MetricFrame | HostFrame | ProbeUpdateStatusFrame;

// 探针发来的主机帧: 声明主体, 指标, 卡片, 更新进度; 只认探针连接, 且主体必须是它声明过的
export function probeFrame(core: Core, ws: WebSocket, att: Attachment, frame: ProbeFrame): void {
  if (!isProbe(att)) return;
  const metrics = core.metrics;
  if (frame.t === "offer") {
    ws.serializeAttachment({ ...att, offer: frame.subjects, demand: [] } satisfies Attachment);
    metrics.rebalance();
    return;
  }
  if (!(att.offer ?? []).includes(frame.subject)) return;
  if (frame.t === "metric") metrics.relay(frame, false);
  else if (frame.t === "host") core.agentGui.watchHost(ws, () => metrics.host(ws, att, frame));
  // 更新进度 (#206) 只转给在看这台主机的客户端
  else for (const w of metrics.watchers(frame.subject)) sendFrame(w, frame);
}
