import { PATH_PLUGIN_SETTINGS, type PluginSettingsInput, type PluginSettingsView } from "@hx-aioa/protocol";
import { GET, PUT } from "../constants";
import { type ReqCtx, ROOM, type Route, route } from "../core";
import { fail, json, readJson } from "../http";
import { acct, pluginParam } from "./allow-common";
import { ownedByDeploy } from "./l2a";
import { pushPlugin } from "./notify";

// 这个账号能看到的设置项: 插件已放行且本账号能用 (启用与否都能改, 启用后立刻生效)
const declOf = (c: ReqCtx, uid: string, id: string) => (c.core.kernel.usable(uid, id) ? (c.core.kernel.get(id)?.manifest.contributes?.settings ?? []) : null);
const notAllowed = (id: string) => fail(404, `插件 ${id} 没有放行`, "not_found");

function view(c: ReqCtx, uid: string, id: string): Response {
  const decl = declOf(c, uid, id);
  if (!decl) return notAllowed(id);
  return json({ plugin: id, items: c.core.psettings.items(uid, id, decl) } satisfies PluginSettingsView);
}

// 部署级插件的设置只有一份, 记在主人名下, 只有主人能改; 其余按账号
const ownerOf = (c: ReqCtx, uid: string, id: string) => (ownedByDeploy(id) ? c.core.users.ownerId() : uid);

async function put(c: ReqCtx): Promise<Response> {
  const caller = acct(c);
  const id = pluginParam(c);
  const uid = ownerOf(c, caller, id);
  if (uid !== caller) return fail(403, `${id} 的设置归整个部署, 只有主人能改`, "forbidden");
  const decl = declOf(c, uid, id);
  if (!decl) return notAllowed(id);
  const b = (await readJson(c.req)) as Partial<PluginSettingsInput> | undefined;
  if (!b || typeof b.values !== "object" || b.values === null || Array.isArray(b.values)) return fail(400, "要写 values: { 设置 id: 值 }");
  const err = c.core.psettings.put(uid, id, decl, b.values);
  if (err) return fail(400, err);
  // 客户端重拉, 服务端插件的 changed 钩子也会收到 (可借此失效自己的缓存)
  pushPlugin(c.core, id, "updated", { uid });
  return view(c, uid, id);
}

function get(c: ReqCtx): Response {
  const id = pluginParam(c);
  return view(c, ownerOf(c, acct(c), id), id);
}

export const SETTINGS_ROUTES: Route[] = [route(GET, PATH_PLUGIN_SETTINGS, ROOM, get), route(PUT, PATH_PLUGIN_SETTINGS, ROOM, put)];
