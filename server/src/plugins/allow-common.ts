import { CLIENT_POINTS, isPluginId, resolvePluginId, type ExtPoint } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, ERR_FORBIDDEN } from "../constants";
import type { ReqCtx } from "../core";
import { ApiFail, pathParam } from "../http";
import { clientOfUrl, fitOf } from "./client";
import { acctOf } from "./who";

// 插件接口共用: 路径里的插件 id, 请求落在哪个账号, 这个账号在某扩展点上对这个端生效的贡献
const param = (c: ReqCtx, i: number) => pathParam(c.params, i);

export function pluginParam(c: ReqCtx): string {
  const id = resolvePluginId(param(c, 0));
  if (!isPluginId(id)) throw new ApiFail(400, CODE_BAD_REQUEST, "插件 id 不合法");
  return id;
}

export function acct(c: ReqCtx): string {
  const uid = acctOf(c.core, c.who);
  if (!uid || !(c.who.owner || c.who.member)) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  return uid;
}

/** 这个账号在某扩展点上生效, 且请求方这个端能渲染的贡献 (#156): 插件不支持这个端, 或单项写了 clients 且不含这个端的不给; 服务端执行的扩展点照常。 */
export function effective(c: ReqCtx, uid: string, point: ExtPoint) {
  const ref = clientOfUrl(c.url);
  const byClient = CLIENT_POINTS.includes(point);
  return c.core.kernel
    .contributions(uid, point)
    .map((e) => ({ ...e.c, plugin: e.plugin, client: fitOf(c.core.kernel.get(e.plugin)?.manifest ?? {}, ref) }))
    .filter((e) => !byClient || (e.client.level !== "unsupported" && (!e.clients || e.clients.includes(ref.kind))));
}
