import type { Core } from "../core";
import type { Pipeline } from "../pipeline";
import { relayMentions } from "../api-agent-next";
import { CtxService, type WsHost } from "./service";

/** Hub 装配: 外接令牌服务, 并挂上落库后的触发判定 (外接令牌, 与 @ 定时巡群 #752)。 */
export function ctxParts(sql: SqlStorage, host: WsHost | null, core: () => Core, pipeline: Pipeline): { ctx: CtxService } {
  const ctx = new CtxService(sql, host, core);
  pipeline.onSaved = (ev) => {
    ctx.onSaved(ev);
    void relayMentions(core(), ev);
  };
  return { ctx };
}
