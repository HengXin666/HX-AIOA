import { CAP_WORKSPACE_LINK } from "@hx-aioa/protocol";
import { bearerOf } from "../auth";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, json } from "../http";
import type { HxoaHub } from "../hxoa/plugin";
import { capOn } from "../plugins/caps";
import { overviewTokenForAgent } from "../hxoa/overview-token";
import { errCtxPermMissing } from "./constants";
import { agentWorkspaces } from "./grant-points";
import type { CtxReq } from "./route";
import { ctxRooms } from "./access";
import { CtxReader } from "./view";

/** GET /ctx/overview/token (#1115): 要 read; 范围是 hxaioa workspaces 能用的工作区与它能读的群 (外接 Agent 行按群名归类), 1 小时只读。 */
export async function overviewToken(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const hub = capOn<HxoaHub>(c.core, CAP_WORKSPACE_LINK);
  if (!hub) throw new ApiFail(404, "not_found", "hxoa 插件没开");
  const list = await agentWorkspaces(c.core, { grant: c.grant, token: bearerOf(c.req) });
  const rd = new CtxReader(c.core, c.grant);
  const rooms = ctxRooms(c.core, c.grant).filter((r) => rd.sees(r)).map((r) => rd.roomName(r));
  return json(await overviewTokenForAgent(hub, c.grant.id, list, Date.now(), rooms, (g) => c.core.ctx.store.grant(g)?.name));
}
