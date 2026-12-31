import { E2eRooms } from "./e2e-room";
import { e2ePeople } from "./e2e-people";
import type { Accounts } from "../accounts/service";
import type { Timers } from "../timers";
import type { Core } from "../core";
import type { Pipeline } from "../pipeline";
import { relayMentions } from "../api-agent-next";
import { CtxService, type WsHost } from "./service";
import { FlowStore } from "../workflow/flow-store";
import { WorkflowD1 } from "../workflow/d1";
import { flowKeyword } from "../workflow/flow-run";
import { AvatarStore } from "../avatar/store";
import { handoffChase } from "./handoff-quant";

/** Hub 装配: 外接令牌服务, 并挂上落库后的触发判定 (外接令牌, @ 定时巡群 #752, 工作流关键词 #819); 用户工作流 (#819) 的存储按外接令牌派活, 放插件自己的 D1 (wfDb, #1440), 没绑就没有。 */
export function ctxParts(sql: SqlStorage, host: WsHost | null, core: () => Core, pipeline: Pipeline, timers?: Timers, acct?: () => Accounts, wfDb?: D1Database): { ctx: CtxService; flows?: FlowStore; e2e: E2eRooms; avatars: AvatarStore } {
  const ctx = new CtxService(sql, host, core);
  pipeline.onSaved = (ev) => {
    ctx.onSaved(ev);
    void relayMentions(core(), ev);
    void flowKeyword(core(), ev);
    void handoffChase(core(), ev); // 主人在同一件事里追问 (#2420)
  };
  const e2e = new E2eRooms(sql, timers);
  // 测试群的一次性账号走主 Hub 的账号目录 (#1295)
  if (acct) e2e.people = e2ePeople(acct);
  const wf = wfDb ? new WorkflowD1(wfDb, sql) : null;
  return { ctx, ...(wf ? { flows: new FlowStore(wf) } : {}), e2e, avatars: new AvatarStore(sql) };
}
