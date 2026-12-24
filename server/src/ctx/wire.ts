import { E2eRooms } from "./e2e-room";
import { e2ePeople } from "./e2e-people";
import type { Accounts } from "../accounts/service";
import type { Timers } from "../timers";
import type { Core } from "../core";
import type { Pipeline } from "../pipeline";
import { relayMentions } from "../api-agent-next";
import { CtxService, type WsHost } from "./service";
import { WfStore } from "../workflow/store";
import { FlowStore } from "../workflow/flow-store";
import { flowKeyword } from "../workflow/flow-run";

/** Hub 装配: 外接令牌服务, 并挂上落库后的触发判定 (外接令牌, @ 定时巡群 #752, 工作流关键词 #819); 评审节点 (#769) 与用户工作流 (#819) 的存储按外接令牌派活, 一起建。 */
export function ctxParts(sql: SqlStorage, host: WsHost | null, core: () => Core, pipeline: Pipeline, timers?: Timers, acct?: () => Accounts): { ctx: CtxService; workflow: WfStore; flows: FlowStore; e2e: E2eRooms } {
  const ctx = new CtxService(sql, host, core);
  pipeline.onSaved = (ev) => {
    ctx.onSaved(ev);
    void relayMentions(core(), ev);
    void flowKeyword(core(), ev);
  };
  const e2e = new E2eRooms(sql, timers);
  // 测试群的一次性账号走主 Hub 的账号目录 (#1295)
  if (acct) e2e.people = e2ePeople(acct);
  return { ctx, workflow: new WfStore(sql), flows: new FlowStore(sql), e2e };
}
