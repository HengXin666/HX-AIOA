import { PATH_PLUGIN_TRUST, PATH_PLUGIN_TRUST_LIST, PATH_PLUGIN_TRUST_SOURCE, type PluginTrustInput, type PluginTrustSet, type PluginTrustView, type SourceTrustSet } from "@hx-aioa/protocol";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, GET, PUT } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, fail, json, pathParam, readJson } from "../http";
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
  const id = pluginParam(c);
  const via = c.core.trust.get(id)?.via;
  // 由整源信任带上的: 单独关了下一轮又会被源带回来, 要去市场源页关整源
  if (via) return fail(409, `${id} 随私有源整源信任, 到市场源页关掉 "信任此源全部插件"`, CODE_CONFLICT);
  c.core.trust.drop(id);
  return json({ ok: true });
}

// 整源信任 (#203): 只给主人的私有源; 护栏与单个插件的始终信任完全一样 (同一个 trustSweep)
async function putSource(c: ReqCtx): Promise<Response> {
  const body = ((await readJson(c.req)) ?? {}) as PluginTrustInput;
  const uid = owner(c);
  const id = pathParam(c.params, 0);
  if (!c.core.market.isPrivate(id)) return fail(409, "只有私有源能整源信任", CODE_CONFLICT);
  const t = { by: uid, at: Date.now(), ...(body.major === true ? { major: true as const } : {}) };
  c.core.trust.putSource(id, t);
  const results = await trustSweep(c.core, undefined, id);
  return json({ trust: t, results } satisfies SourceTrustSet);
}

function dropSource(c: ReqCtx): Response {
  owner(c);
  c.core.trust.dropSource(pathParam(c.params, 0));
  return json({ ok: true });
}

export const TRUST_ROUTES: Route[] = [
  route(GET, PATH_PLUGIN_TRUST_LIST, ROOM, list),
  route(PUT, PATH_PLUGIN_TRUST, ROOM, put),
  route(DELETE, PATH_PLUGIN_TRUST, ROOM, drop),
  route(PUT, PATH_PLUGIN_TRUST_SOURCE, ROOM, putSource),
  route(DELETE, PATH_PLUGIN_TRUST_SOURCE, ROOM, dropSource),
];
