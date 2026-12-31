import {
  PATH_PLUGIN_ALLOW,
  PATH_PLUGIN_ALLOW_LIST,
  PATH_PLUGIN_CHOICE,
  PATH_PLUGIN_CONTRIB,
  PATH_PLUGIN_ENABLED,
  CODE_NEEDS_DEPS,
  L2A_PLUGINS,
  PLUGIN_DAILY_BUDGET,
  CLIENT_POINTS,
  THEMES_POINT,
  cardOf,
  isExtPoint,
  isPluginId,
  resolvePluginId,
  type ExtPoint,
  type PluginAllowInput,
  type PluginAllowView,
  type PluginContribView,
} from "@hx-aioa/protocol";
import { CODE_PLUGIN_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_FORBIDDEN, ERR_NO_RESOURCE, GET, PUT } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, fail, json, readJson, pathParam } from "../http";
import { ACTION_ROUTES } from "./api-actions";
import { COMMAND_ROUTES } from "./api-command";
import { SLOT_ROUTES } from "./api-slot";
import { VIEW_ROUTES } from "./api-view";
import { SENSE_ROUTES } from "./sense";
import { AllowFail, applyAllow } from "./allow-apply";
import { TRUST_ROUTES } from "./api-trust";
import { DEFAULT_ON_ROUTES } from "./default-on";
import { acct, effective, pluginParam } from "./allow-common";
import { SETTINGS_ROUTES } from "./api-settings";
import { purgeL2a } from "./l2a";
import { dropDev } from "./api-dev";
import { teardown } from "./api";
import { pushPlugin } from "./notify";
import { CODE_NOT_ALLOWED } from "./update";
import { acctOf, isAdmin } from "./who";
import { clientOfUrl, fitOf } from "./client";
import { servedThemes } from "./themes";

const QUERY_PURGE = "purge";
const QUERY_FORCE = "force";

const param = (c: ReqCtx, i: number) => pathParam(c.params, i);



function admin(c: ReqCtx): string {
  const uid = acct(c);
  if (!isAdmin(c.who)) throw new ApiFail(403, CODE_FORBIDDEN, "只有管理员能放行或撤销插件");
  return uid;
}

function view(c: ReqCtx, uid: string): PluginAllowView {
  const k = c.core.kernel;
  const admin = isAdmin(c.who);
  // 私有插件放行后也按账号独享 (#200): 子号看得到, 自己启用
  const allow = k.visible(uid);
  return { allow, enabled: k.enabledOf(uid), choices: k.choicesFor(uid), budget: { total: k.check().total, limit: PLUGIN_DAILY_BUDGET }, admin, server: [...L2A_PLUGINS], dev: admin && k.devMode(uid) };
}

function getAllow(c: ReqCtx): Response {
  return json(view(c, acct(c)));
}

async function putAllow(c: ReqCtx): Promise<Response> {
  // 先读完请求体再判断, 提前拒绝时留着没读的流会卡住同一连接的下一个请求
  const body = ((await readJson(c.req)) ?? {}) as PluginAllowInput;
  const by = admin(c);
  const id = pluginParam(c);
  // 检查与写白名单和始终信任的自动放行 (#202) 共用 applyAllow
  try {
    const { row, requests, total } = await applyAllow(c.core, id, { by, owner: c.who.owner }, { version: body.version, defaults: body.defaults, digest: body.digest });
    return json({ allow: row.meta, requests, total });
  } catch (e) {
    if (e instanceof AllowFail) return fail(e.status, e.message, e.code, e.extra);
    throw e;
  }
}

async function deleteAllow(c: ReqCtx): Promise<Response> {
  admin(c);
  const id = pluginParam(c);
  const row = c.core.kernel.get(id);
  if (!row) return fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
  // 开发插件: 只有主人能撤别人的 (开发者被降级或删除后留下的也能清)
  if (row.meta.dev) {
    if (!c.who.owner) return fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
    await dropDev(c.core, row.meta.by, id);
    return json({ ok: true });
  }
  // 去掉它之后白名单也要能共存: 比如它是某单选扩展点的默认, 或别的插件依赖它提供的服务
  const after = c.core.kernel.check(undefined, id);
  if (after.conflicts.length) return fail(409, `撤销 ${id} 后白名单会冲突, 先给其它提供者指定默认或撤销依赖它的插件`, CODE_PLUGIN_CONFLICT, { conflicts: after.conflicts });
  // 私有插件只有主人能撤 (私有源是主人的); 放行后各账号都可能启用了 (#200), 撤掉的推送发给所有人
  if (row.meta.private && !c.who.owner) return fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
  c.core.kernel.revoke(id);
  c.core.trust.drop(id);
  await teardown(c.core, id);
  pushPlugin(c.core, id, "revoked");
  return json({ ok: true });
}

async function enable(c: ReqCtx): Promise<Response> {
  const uid = acct(c);
  const id = pluginParam(c);
  if (!c.core.kernel.usable(uid, id)) return fail(403, `插件 ${id} 还没被管理员放行`, CODE_NOT_ALLOWED);
  const unmet = c.core.l2a.unmet(uid, id);
  if (unmet.length) return fail(409, `${id} 依赖的服务还没有启用的提供者: ${unmet.join(", ")}, 请先启用提供它们的插件`, CODE_NEEDS_DEPS);
  c.core.kernel.markPicked(uid, id);
  if (c.core.kernel.setEnabled(uid, id, true)) pushPlugin(c.core, id, "enabled", { uid, version: c.core.kernel.get(id)!.meta.version });
  return json(view(c, uid));
}

// 停用; ?purge=1 同时清掉这个账号在该插件下的全部数据。主人停用时一并拆掉 Agent 与工作台
async function disable(c: ReqCtx): Promise<Response> {
  const uid = acct(c);
  const id = pluginParam(c);
  const deps = c.url.searchParams.get(QUERY_FORCE) === "1" ? [] : c.core.l2a.dependents(uid, id);
  if (deps.length) return fail(409, `${deps.join(", ")} 依赖 ${id} 提供的服务, 请先停用它们 (或带 ?force=1 强制停用)`, CODE_NEEDS_DEPS);
  c.core.kernel.markPicked(uid, id);
  const changed = c.core.kernel.setEnabled(uid, id, false);
  if (uid === c.core.users.ownerId()) await teardown(c.core, id);
  const purged = c.url.searchParams.get(QUERY_PURGE) === "1" ? c.core.pdata.purge(uid, id) + c.core.psettings.purge(uid, id) + (await purgeL2a(c.core, uid, id)) : 0;
  if (changed) pushPlugin(c.core, id, "disabled", { uid });
  return json({ ...view(c, uid), purged });
}

async function choose(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as { plugin?: unknown } | undefined;
  const uid = acct(c);
  const point = param(c, 0);
  const plugin = typeof body?.plugin === "string" ? body.plugin : null;
  const err = c.core.kernel.choose(uid, point, plugin);
  if (err) return fail(400, err);
  return json(view(c, uid));
}


function contrib(c: ReqCtx): Response {
  const uid = acct(c);
  const point = param(c, 0);
  if (!isExtPoint(point)) return fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
  const items = effective(c, uid, point);
  // 主题 (S1): 补上解析后的主题与图片代理地址, 客户端不再拉主题文件; 仍走这条边缘缓存的启动读
  return json({ point, card: cardOf(point), items: point === THEMES_POINT ? servedThemes(c.core, items) : items } satisfies PluginContribView);
}

export const ALLOW_ROUTES: Route[] = [
  route(GET, PATH_PLUGIN_CONTRIB, ROOM, contrib),
  route(GET, PATH_PLUGIN_ALLOW_LIST, ROOM, getAllow),
  route(PUT, PATH_PLUGIN_ALLOW, ROOM, putAllow),
  route(DELETE, PATH_PLUGIN_ALLOW, ROOM, deleteAllow),
  route(PUT, PATH_PLUGIN_ENABLED, ROOM, enable),
  route(DELETE, PATH_PLUGIN_ENABLED, ROOM, disable),
  route(PUT, PATH_PLUGIN_CHOICE, ROOM, choose),
  ...SETTINGS_ROUTES,
  ...COMMAND_ROUTES,
  ...ACTION_ROUTES,
  ...VIEW_ROUTES,
  ...SENSE_ROUTES,
  ...SLOT_ROUTES,
  ...TRUST_ROUTES,
  ...DEFAULT_ON_ROUTES,
];

