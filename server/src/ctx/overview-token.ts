import { HXOA_PLUGIN } from "@hx-aioa/protocol";
import { bearerOf } from "../auth";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, json } from "../http";
import type { HxoaHub } from "../hxoa/plugin";
import { overviewTokenForAgent } from "../hxoa/overview-token";
import { errCtxPermMissing } from "./constants";
import { agentWorkspaces } from "./grant-points";
import type { CtxReq } from "./route";

/** GET /ctx/overview/token (#1115): 要 read; 范围同 hxaioa workspaces 能用的工作区, 1 小时只读; hxoa 插件没开时回空主机。 */
export async function overviewToken(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  if (!c.core.l2a.on(HXOA_PLUGIN)) throw new ApiFail(404, "not_found", "hxoa 插件没开");
  const hub = c.core.l2a.get(HXOA_PLUGIN) as HxoaHub;
  const list = await agentWorkspaces(c.core, { grant: c.grant, token: bearerOf(c.req) });
  return json(await overviewTokenForAgent(hub, c.grant.id, list));
}
