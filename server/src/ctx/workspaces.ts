import { CTX_WS_PROMPT_Q } from "@hx-aioa/protocol";
import { bearerOf } from "../auth";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, json } from "../http";
import { errCtxPermMissing } from "./constants";
import { agentWorkspaces } from "./grant-points";
import type { CtxReq } from "./route";

/** GET /ctx/workspaces (#749): 要 read; 列表与选机都在切点 agent.workspaces, 外接令牌明文交给切面解出或封存各台的连接令牌。 */
export async function workspaces(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const prompt = c.url.searchParams.get(CTX_WS_PROMPT_Q)?.trim();
  return json(await agentWorkspaces(c.core, { grant: c.grant, token: bearerOf(c.req), ...(prompt ? { prompt } : {}) }));
}
