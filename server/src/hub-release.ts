import type { Core } from "./core";
import type { Timers } from "./timers";
import { hostOffline } from "./host-alerts";
import { onlineChanged } from "./online";
import { type Attachment, attOf } from "./sockets";

/** 连接断开或出错: 清掉它的订阅与在线, 附件里的瞬时字段置空, 依赖它的广播重算; 探针断开时等离线提醒发完。 */
export function releaseWs(core: Core, ws: WebSocket): Promise<void> {
  const att = attOf(ws);
  core.sockets.reset(ws);
  // 这个人最后一条前台连接断了才算下线
  if (att.role === "client" && !att.bg && att.uid && !core.sockets.onlineUids(core.users.ownerId()).has(att.uid)) onlineChanged(core, att.uid, false);
  ws.serializeAttachment({ ...att, watch: [], offer: [], agents: [], host: undefined, terms: [] } satisfies Attachment);
  core.terms.release(ws, att);
  if (att.host) core.metrics.offline(att.host);
  core.metrics.rebalance();
  if (att.host) core.metrics.broadcastHosts();
  core.agentGui.probeGone(att);
  if (att.role === "agent") core.agents.broadcastAgents();
  if (att.role === "chat") core.presence.listenerChanged(att.reads ?? [], ws);
  return att.host ? hostOffline(core, att.host) : Promise.resolve();
}

/** 事件末重算人员池镜像, 变了才推给读副本 (#1803); 推不出去不影响这次事件。 */
export const agentsAfter = (core: Core): Promise<void> => (core.ctx?.stream.agents.poke() ?? Promise.resolve()).catch((e: unknown) => console.error("人员池镜像推送失败:", e));

/** 请求收尾: 人员池推帧, 往后推过的闹钟到点前按最早到期补写一次 (#1961); 都不影响这次事件。 */
export const requestAfter = (core: Core, timers: Pick<Timers, "settle">): Promise<void> =>
  agentsAfter(core).then(() => timers.settle().catch((e: unknown) => console.error("闹钟补写失败:", e)));
