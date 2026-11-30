import { PATH_PLUGIN_TRUST, PATH_PLUGIN_TRUST_LIST, type PluginTrustInput, type PluginTrustSet, type PluginTrustView } from "@hx-aioa/protocol";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, GET, PUT } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, fail, json, readJson } from "../http";
import { acct, pluginParam } from "./allow-common";
import { trustSweep } from "./trust";
import { trustView } from "./trust-store";

// 始终信任 (#202): 只有主人能看能改; 打开时立即检查一次
function owner(c: ReqCtx): string {
  const uid = acct(c);
  if (!c.who.owner) throw new ApiFail(403, CODE_FORBIDDEN, "只有主人能设置始终信任");
  return uid;
}

function list(c: ReqCtx): Response {
  owner(c);
  return json({ trust: c.core.trust.list().map(trustView), log: c.core.trust.logs() } satisfies PluginTrustView);
}

async function put(c: ReqCtx): Promise<Response> {
  // 先读完请求体再判断, 提前拒绝时留着没读的流会卡住同一连接的下一个请求
  const body = ((await readJson(c.req)) ?? {}) as PluginTrustInput;
  const uid = owner(c);
  const id = pluginParam(c);
  const row = c.core.kernel.get(id);
  if (!row) return fail(404, `${id} 还没放行, 第一次要手动放行`, CODE_NOT_FOUND);
  if (row.meta.dev) return fail(409, "开发插件不能设为始终信任", CODE_CONFLICT);
  // 重新打开或改 "含大版本" 都清掉已处理的版本, 让之前被拦的版本按新开关再判一次
  const t = { id, by: uid, at: Date.now(), ...(body.major === true ? { major: true as const } : {}) };
  c.core.trust.put(t);
  const [result] = await trustSweep(c.core, id);
  return json({ trust: trustView(t), ...(result ? { result } : {}) } satisfies PluginTrustSet);
}

function drop(c: ReqCtx): Response {
  owner(c);
  c.core.trust.drop(pluginParam(c));
  return json({ ok: true });
}

export const TRUST_ROUTES: Route[] = [route(GET, PATH_PLUGIN_TRUST_LIST, ROOM, list), route(PUT, PATH_PLUGIN_TRUST, ROOM, put), route(DELETE, PATH_PLUGIN_TRUST, ROOM, drop)];
