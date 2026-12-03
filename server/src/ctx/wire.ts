import type { Core } from "../core";
import type { Pipeline } from "../pipeline";
import { CtxService, type WsHost } from "./service";

/** Hub 装配: 外接令牌服务, 并挂上落库后的触发判定。 */
export function ctxParts(sql: SqlStorage, host: WsHost | null, core: () => Core, pipeline: Pipeline): { ctx: CtxService } {
  const ctx = new CtxService(sql, host, core);
  pipeline.onSaved = (ev) => ctx.onSaved(ev);
  return { ctx };
}
