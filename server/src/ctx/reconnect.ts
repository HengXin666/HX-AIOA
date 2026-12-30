import { AGENT_KIND_CAPS, ctxSourceId, PATH_CTX_GRANT_RECONNECT, type CtxDispatchBridgeReq, type CtxGrant, type CtxGrantReconnected } from "@hx-aioa/protocol";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, POST } from "../constants";
import { ROOM, type Core, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { idParam, uidOf } from "../projects/access";
import { topicNote } from "../topic/service";
import { aop } from "../aop/run";
import { errCtxPermMissing } from "./constants";
import { bridgeCore } from "./dispatch";
import { passGate } from "./dispatch-gate";
import { revokeGrant } from "./grant-points";
import { wsLanded } from "./pool";
import { handoverGrant } from "./workspaces";
import type { CtxReq } from "./route";

// 取消重开 (#1821): 连不上工作区的桥接 Agent (多是没带工作区的存量旧接入), 一句话收回旧令牌, 同一网关 Agent 按原范围 (群 / 议题 / 项目 / 域 / 工作区, #2209) 与名字带工作区重新接。
// 不看议题开没开, 不看它在群里待命还是在跑: 旧令牌先收回 (它马上读不到群), 新令牌照新接的走 (移组改名, 铸令牌, 签工作区登录, 接入说明直送它本人)。
const DISPATCH = "dispatch";
const ERR_GONE = "外接令牌不存在 (已取消或已重开过; hxaioa ctx bridges 看它现在的令牌)";
const ERR_NOT_BRIDGE = "它不是经网关调度接进来的 Agent (没有网关账号), 没法自动重新接; 结束后按原方式重新接入";
const ERR_WHO = "只有接入它的人能取消重开";
const ERR_AGAIN = "旧接入已取消, 重新接入没成";

/** 取消重开: by 是调度身份 (要有 dispatch; 网页 / 安卓入口用接入人自己的身份现给), 只碰 by.uid 自己接入的。 */
export async function reconnect(core: Core, url: URL, by: CtxGrant, old: CtxGrant | undefined): Promise<CtxGrantReconnected> {
  if (!old || old.uid !== by.uid) throw new ApiFail(404, CODE_NOT_FOUND, ERR_GONE);
  if (!AGENT_KIND_CAPS[old.kind].bridged || !old.target?.gateway || !old.target.agentId) throw new ApiFail(409, CODE_CONFLICT, ERR_NOT_BRIDGE);
  const s = old.scope;
  const t = old.target;
  // #2209: 项目 / 域 / 工作区范围的按原范围重颁 (req.scope), 不再拒
  const at = s.kind === "room" ? { room: s.channel, ...(s.topic ? { topic: s.topic } : {}) } : { room: "", scope: s };
  const req: CtxDispatchBridgeReq = { gateway: t.gateway, agentId: t.agentId, ...at, name: old.name, workspace: true, reconnect: true };
  // 急停与预算熔断 (#2424): 拦下先不收回旧令牌
  const stop = await passGate(core, { uid: by.uid, exit: "dispatch.bridge", by: ctxSourceId(by.id), ...(s.kind === "room" ? { room: s.channel, ...(s.topic ? { topic: s.topic } : {}) } : {}), to: old.name });
  if (stop) throw new ApiFail(409, CODE_CONFLICT, stop);
  // #1899: 旧令牌先收回 (连接令牌照收), 补授过的工作区留给新令牌, 接成后搬过去, 没接成清掉
  await revokeGrant(core, old, "handover");
  let out;
  try {
    out = await core.ctx.store.batchGrants(() => aop.run(core, "ctx.dispatch.bridge", { grant: by, req }, bridgeCore(core, url))).then((x) => (s.kind === "room" ? wsLanded(core, req, x) : x));
  } catch (e) {
    await handoverGrant(core, { from: old });
    const msg = e instanceof Error ? e.message : String(e);
    throw new ApiFail(e instanceof ApiFail ? e.status : 502, e instanceof ApiFail ? e.code : CODE_CONFLICT, `${ERR_AGAIN}: ${msg}`);
  }
  const carried = (await handoverGrant(core, { from: old, to: out.grant })).carried.length;
  const grant = carried ? (core.ctx.store.grant(out.grant.id) ?? out.grant) : out.grant;
  const topic = s.kind === "room" && s.topic !== undefined ? core.chats.topics.get(s.topic) : undefined;
  if (topic) await topicNote(core, topic, `${old.name} 取消接入并重新接入 (带工作区)`).catch(() => undefined);
  return { old: old.id, grant, workspace: !!grant.workspace, ...(out.workspaceReport ? { workspaceReport: out.workspaceReport } : {}) };
}

/** POST /ctx/grants/{id}/reconnect: 调度令牌 (有 dispatch) 取消重开自己颁发人名下的桥接 Agent。 */
export async function reconnectByCtx(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes(DISPATCH)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(DISPATCH));
  const old = c.core.ctx.store.grant(decodeURIComponent(c.params[0] ?? "")) ?? undefined;
  return json(await reconnect(c.core, c.url, c.grant, old));
}

/** POST /ctx-grants/{id}/reconnect: 网页 / 安卓群资料里, 接入人自己取消重开; 调度身份用旧令牌现给 dispatch (接入人本人就有调度自己 Agent 的权)。 */
async function reconnectBySite(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const old = c.core.ctx.store.grant(idParam(c)) ?? undefined;
  if (old && old.uid !== uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_WHO);
  const by: CtxGrant | undefined = old ? { ...old, perms: old.perms.includes(DISPATCH) ? old.perms : [...old.perms, DISPATCH] } : undefined;
  return json(await reconnect(c.core, c.url, by ?? ({ uid } as CtxGrant), old));
}

export const CTX_RECONNECT_ROUTES: Route[] = [route(POST, PATH_CTX_GRANT_RECONNECT, ROOM, reconnectBySite)];
