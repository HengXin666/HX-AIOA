import type { HostFrame, MetricFrame, OfferFrame, ProbeUpdateStatusFrame } from "@hx-aioa/protocol";
import type { Core } from "./core";
import { hostSeen } from "./host-alerts";
import { isProbe } from "./metrics";
import { type Attachment, attOf, sendFrame } from "./sockets";

export type ProbeFrame = OfferFrame | MetricFrame | HostFrame | ProbeUpdateStatusFrame;

// 探针发来的主机帧: 声明主体, 指标, 卡片, 更新进度; 只认探针连接, 且主体必须是它声明过的
export function probeFrame(core: Core, ws: WebSocket, att: Attachment, frame: ProbeFrame): Promise<void> | void {
  if (!isProbe(att)) return;
  const metrics = core.metrics;
  if (frame.t === "offer") {
    ws.serializeAttachment({ ...att, offer: frame.subjects, demand: [] } satisfies Attachment);
    metrics.rebalance();
    return;
  }
  if (!(att.offer ?? []).includes(frame.subject)) return;
  if (frame.t === "metric") return metrics.relay(frame, false);
  if (frame.t === "host") {
    core.agentGui.watchHost(ws, () => metrics.host(ws, att, frame));
    const card = attOf(ws).host;
    // 离线恢复与磁盘高占用的铃铛提醒, 只在状态翻转时写
    return card ? hostSeen(core, card) : undefined;
  }
  // 更新进度 (#206) 只转给在看这台主机的客户端
  for (const w of metrics.watchers(frame.subject)) sendFrame(w, frame);
}
