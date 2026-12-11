import { PATH_PLUGIN_IMPORT, PATH_PLUGIN_IMPORTS, PATH_PLUGIN_SOURCE, PATH_PLUGIN_SOURCES, PATH_PLUGIN_SOURCES_REFRESH, type MarketSourceList, type PluginImportInput } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_FORBIDDEN, ERR_NO_RESOURCE, GET, POST } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { fail, json, pathParam, readJson } from "../http";
import { dropImport, importPlugin } from "./market-import";
import { acctOf, isAdmin } from "./who";

// 市场源是整个部署的: 只有管理员能看能改, 加进来的插件照样要管理员逐个放行
async function list(c: ReqCtx): Promise<Response> {
  if (!isAdmin(c.who)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  // 走缓存加载一遍, DO 唤醒后也能显示各源状态 (没过期不发请求)
  await c.core.market.index().catch(() => []);
  return json({ sources: withTrust(c) } satisfies MarketSourceList);
}

// 整源信任 (#203) 只给主人看
function withTrust(c: ReqCtx) {
  const list = c.core.market.sources();
  if (!c.who.owner) return list;
  return list.map((s) => {
    const t = c.core.trust.source(s.id);
    return t ? { ...s, trust: t } : s;
  });
}

async function add(c: ReqCtx): Promise<Response> {
  if (!isAdmin(c.who)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  const body = (await readJson(c.req)) as { link?: unknown } | null;
  if (typeof body?.link !== "string") return fail(400, "需要 link");
  return json(await c.core.market.addSource(body.link, c.who.owner), 201);
}

function remove(c: ReqCtx): Response {
  if (!isAdmin(c.who)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  const id = pathParam(c.params, 0);
  if (c.core.market.isPrivate(id) && !c.who.owner) return fail(403, "私有源只有主人能移除", CODE_FORBIDDEN);
  c.core.trust.dropSource(id);
  return c.core.market.removeSource(id) ? json({ ok: true }) : fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
}

/** 手动刷新: 各源强制重拉索引 (出错的源也立刻重试), 清掉文件缓存。 */
async function refresh(c: ReqCtx): Promise<Response> {
  if (!isAdmin(c.who)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  await c.core.market.refresh();
  return json({ sources: withTrust(c) } satisfies MarketSourceList);
}

// 导入单个插件 (#118): 存进本地导入源, 与第三方源一样要管理员逐个放行
async function addImport(c: ReqCtx): Promise<Response> {
  if (!isAdmin(c.who)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  const body = (await readJson(c.req)) as PluginImportInput | undefined;
  if (!body || typeof body !== "object") return fail(400, "需要 { link } 或 { manifest, prompt?, readme? }");
  return json(await importPlugin(c.core, acctOf(c.core, c.who) ?? c.core.users.ownerId(), body), 201);
}

function removeImport(c: ReqCtx): Response {
  if (!isAdmin(c.who)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  return dropImport(c.core, pathParam(c.params, 0)) ? json({ ok: true }) : fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
}

export const SOURCE_ROUTES: Route[] = [
  route(GET, PATH_PLUGIN_SOURCES, ROOM, list),
  route(POST, PATH_PLUGIN_SOURCES, ROOM, add),
  route(DELETE, PATH_PLUGIN_SOURCE, ROOM, remove),
  route(POST, PATH_PLUGIN_SOURCES_REFRESH, ROOM, refresh),
  route(POST, PATH_PLUGIN_IMPORTS, ROOM, addImport),
  route(DELETE, PATH_PLUGIN_IMPORT, ROOM, removeImport),
];
