import type { CtxGrant, PluginActionList, Scope } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN } from "../constants";
import type { Core, Principal, ReqCtx } from "../core";
import { ApiFail, json } from "../http";
import { actionsFor, argsOf, runAction } from "../plugins/api-actions";
import { errCtxPermMissing } from "./constants";
import type { CtxReq } from "./route";

// 外接令牌用插件动作 (#1170): 当成颁发人账号下一把只读的群 key (只有读群事件的范围, 群范围令牌只碰那个群),
// 写动作只有颁发时放进 grant.actions 的能列能执行 (#2273, 服务端插件颁的本轮令牌); 执行仍走 runAction, 切点 plugin.action.run 与插件路由自己的 need 照常判
const RATE_PER_MIN = 60;
const READ_SCOPE: Scope = "events:read";

export function ctxWho(grant: CtxGrant): Principal {
  const channels = grant.scope.kind === "room" ? [grant.scope.channel] : [];
  return { owner: false, key: { id: grant.id, userId: grant.uid, name: grant.name, prefix: "ctx", scopes: [READ_SCOPE], channels, ratePerMin: RATE_PER_MIN, created: 0 } };
}

const grantWrites = (grant: CtxGrant) => (action: string) => grant.actions?.includes(action) === true;

function reqOf(c: CtxReq): ReqCtx {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  return { req: c.req, url: c.url, params: c.params, who: ctxWho(c.grant), core: c.core as Core };
}

/** GET /ctx/plugin-actions: 颁发人账号启用的插件里的只读动作, 加令牌放行的写动作。 */
export const ctxActions = (c: CtxReq): Response => json({ actions: actionsFor(reqOf(c), grantWrites(c.grant)) } satisfies PluginActionList);

/** POST /ctx/plugin-actions/{插件}/{动作}: 执行一条动作, 令牌没放行的写动作 403。 */
export async function ctxActionRun(c: CtxReq): Promise<Response> {
  const rc = reqOf(c);
  const out = await runAction(rc, decodeURIComponent(c.params[0] ?? ""), decodeURIComponent(c.params[1] ?? ""), await argsOf(c.req), grantWrites(c.grant));
  return json(out.body, out.status);
}
