import {
  PATH_PLUGIN_ALLOW,
  PATH_PLUGIN_ALLOW_LIST,
  PATH_PLUGIN_CHOICE,
  PATH_PLUGIN_CONTRIB,
  PATH_PLUGIN_ENABLED,
  CODE_NEEDS_DEPLOY,
  CODE_NEEDS_DEPS,
  L2A_PLUGINS,
  OFFICIAL_SOURCE,
  PLUGIN_DAILY_BUDGET,
  CLIENT_POINTS,
  SERVICE_PREFIX,
  cardOf,
  isExtPoint,
  isL2a,
  isPluginId,
  resolvePluginId,
  type ExtPoint,
  type PluginAllowInput,
  type PluginAllowView,
  type PluginContribView,
  type PluginManifest,
} from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_PLUGIN_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_FORBIDDEN, ERR_NO_RESOURCE, GET, PUT } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, fail, json, readJson, pathParam } from "../http";
import type { AllowRow } from "./allow-store";
import { SETTINGS_ROUTES } from "./api-settings";
import { ownedByDeploy, purgeL2a } from "./l2a";
import { dropDev } from "./api-dev";
import { teardown } from "./api";
import { pushPlugin } from "./notify";
import { CODE_NOT_ALLOWED, autoUpgrade } from "./update";
import { acctOf, isAdmin } from "./who";
import { privatePlugin } from "./private";
import { relocateMoved } from "./relocate";
import { clientOfUrl, fitOf } from "./client";

const QUERY_PURGE = "purge";
const QUERY_FORCE = "force";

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

function admin(c: ReqCtx): string {
  const uid = acct(c);
  if (!isAdmin(c.who)) throw new ApiFail(403, CODE_FORBIDDEN, "只有管理员能放行或撤销插件");
  return uid;
}

function view(c: ReqCtx, uid: string): PluginAllowView {
  const k = c.core.kernel;
  const admin = isAdmin(c.who);
  // 私有插件不出现在子号的白名单视图里
  const allow = c.who.owner ? k.visible(uid) : k.visible(uid).filter((a) => !privatePlugin(c.core, a.id));
  return { allow, enabled: k.enabledOf(uid), choices: k.choicesFor(uid), budget: { total: k.check().total, limit: PLUGIN_DAILY_BUDGET }, admin, server: [...L2A_PLUGINS], dev: admin && k.devMode(uid) };
}

function getAllow(c: ReqCtx): Response {
  return json(view(c, acct(c)));
}

// 默认提供者只能是这个插件自己提供的单选扩展点或服务
function badDefault(m: PluginManifest, d: string): boolean {
  if (d.startsWith(SERVICE_PREFIX)) return !Object.hasOwn(m.provides ?? {}, d);
  return !(isExtPoint(d) && cardOf(d) === "single" && (m.contributes?.[d] ?? []).length > 0);
}

async function putAllow(c: ReqCtx): Promise<Response> {
  // 先读完请求体再判断, 提前拒绝时留着没读的流会卡住同一连接的下一个请求
  const body = ((await readJson(c.req)) ?? {}) as PluginAllowInput;
  const by = admin(c);
  const id = pluginParam(c);
  if (c.core.kernel.get(id)?.meta.dev) return fail(409, `${id} 被一个开发插件占用, 主人可以先撤销它`, CODE_CONFLICT);
  // 官方源放行绕过缓存拿最新; 第三方按管理员看过的那份 (digest) 放行, 内容变了就拒绝
  const cached = await c.core.market.sourceOf(id);
  // 先拦再拉: 别的管理员不能借主人的令牌拉私有内容
  if (!c.who.owner && privatePlugin(c.core, id, cached.id)) return fail(403, `${id} 来自主人的私有源, 只有主人能放行`, CODE_FORBIDDEN);
  const { m: manifest, src } = await c.core.market.manifestAt(id, cached.official ? "fresh" : "latest");
  // 官方源搬到主人私有源的 (#124) 不算换作者: 就地换源后按更新处理, 启用与数据保留
  if (c.who.owner && src.private) await relocateMoved(c.core, id);
  const was = c.core.kernel.get(id)?.meta.source ?? OFFICIAL_SOURCE;
  // 换源等于换作者: 必须先撤销旧的再放行, 不能当成 "更新"
  if (c.core.kernel.get(id) && was !== src.id) return fail(409, `${id} 现在来自另一个市场源 (${src.name}), 先撤销旧的再放行`, CODE_CONFLICT);
  if (manifest.server && !isL2a(id)) return fail(409, `${id} 带服务端代码, 要先合进仓库并部署后才能放行`, CODE_NEEDS_DEPLOY);
  if (body.version && body.version !== manifest.version) return fail(409, `市场当前是 ${manifest.version}, 只能放行这个版本`, CODE_CONFLICT);
  const prompt = await c.core.market.file(id, manifest.prompt, src.official);
  if (src.official) {
    // 两次拉取之间市场可能换了版本, 再核对一次, 免得存下 "旧清单配新提示词"
    if ((await c.core.market.manifest(id, "fresh")).version !== manifest.version) return fail(409, "市场正在更新, 稍后再放行", CODE_CONFLICT);
  } else if (body.digest !== (await c.core.market.digest(id))) return fail(409, "插件内容和你在详情里看到的不一致, 重新打开详情再放行", CODE_CONFLICT);
  const defaults = Array.isArray(body.defaults) ? body.defaults.filter((d): d is string => typeof d === "string") : (c.core.kernel.get(id)?.meta.defaults ?? []);
  const bad = defaults.find((d) => badDefault(manifest, d));
  if (bad) return fail(400, `${id} 不提供单选扩展点或服务 ${bad}`);
  const row: AllowRow = { meta: { id, version: manifest.version, name: manifest.name, by, at: Date.now(), ...(defaults.length ? { defaults } : {}), ...(src.official ? {} : { source: src.id }), ...(src.private ? { private: true as const } : {}) }, manifest, prompt };
  const result = c.core.kernel.check(row);
  if (result.conflicts.length) return fail(409, `${id} 与白名单冲突, 没有放行`, CODE_PLUGIN_CONFLICT, { conflicts: result.conflicts, requests: result.requests, total: result.total });
  const prev = c.core.kernel.get(id)?.meta.version;
  c.core.kernel.put(row);
  pushPlugin(c.core, id, prev ? "updated" : "allowed", { version: manifest.version });
  await autoUpgrade(c.core, id);
  return json({ allow: c.core.kernel.get(id)!.meta, requests: result.requests, total: result.total });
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
  // 私有插件只有主人能撤, 撤掉后的推送也只给主人 (白名单行没了就判断不出来, 先记下)
  const priv = !!row.meta.private;
  if (priv && !c.who.owner) return fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
  c.core.kernel.revoke(id);
  await teardown(c.core, id);
  pushPlugin(c.core, id, "revoked", priv ? { uid: c.core.users.ownerId() } : {});
  return json({ ok: true });
}

async function enable(c: ReqCtx): Promise<Response> {
  const uid = acct(c);
  const id = pluginParam(c);
  if (!c.core.kernel.usable(uid, id)) return fail(403, `插件 ${id} 还没被管理员放行`, CODE_NOT_ALLOWED);
  // 数据属于整个部署的服务端插件只看主人的启用, 子号开了也没用, 直接说清楚
  if (ownedByDeploy(id) && uid !== c.core.users.ownerId()) return fail(400, `${id} 归整个部署, 只有主人启用才生效`);
  if (privatePlugin(c.core, id) && uid !== c.core.users.ownerId()) return fail(403, `${id} 来自主人的私有源, 只供主人使用`, CODE_FORBIDDEN);
  const unmet = c.core.l2a.unmet(uid, id);
  if (unmet.length) return fail(409, `${id} 依赖的服务还没有启用的提供者: ${unmet.join(", ")}, 请先启用提供它们的插件`, CODE_NEEDS_DEPS);
  if (c.core.kernel.setEnabled(uid, id, true)) pushPlugin(c.core, id, "enabled", { uid, version: c.core.kernel.get(id)!.meta.version });
  return json(view(c, uid));
}

// 停用; ?purge=1 同时清掉这个账号在该插件下的全部数据。主人停用时一并拆掉 Agent 与工作台
async function disable(c: ReqCtx): Promise<Response> {
  const uid = acct(c);
  const id = pluginParam(c);
  const deps = c.url.searchParams.get(QUERY_FORCE) === "1" ? [] : c.core.l2a.dependents(uid, id);
  if (deps.length) return fail(409, `${deps.join(", ")} 依赖 ${id} 提供的服务, 请先停用它们 (或带 ?force=1 强制停用)`, CODE_NEEDS_DEPS);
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

/** 这个账号在某扩展点上生效, 且请求方这个端能渲染的贡献 (#156): 插件不支持这个端, 或单项写了 clients 且不含这个端的不给; 服务端执行的扩展点照常。 */
export function effective(c: ReqCtx, uid: string, point: ExtPoint) {
  const ref = clientOfUrl(c.url);
  const byClient = CLIENT_POINTS.includes(point);
  return c.core.kernel
    .contributions(uid, point)
    .map((e) => ({ ...e.c, plugin: e.plugin, client: fitOf(c.core.kernel.get(e.plugin)?.manifest ?? {}, ref) }))
    .filter((e) => !byClient || (e.client.level !== "unsupported" && (!e.clients || e.clients.includes(ref.kind))));
}

function contrib(c: ReqCtx): Response {
  const uid = acct(c);
  const point = param(c, 0);
  if (!isExtPoint(point)) return fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
  return json({ point, card: cardOf(point), items: effective(c, uid, point) } satisfies PluginContribView);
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
];

