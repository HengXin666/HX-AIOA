import { PATH_PLUGIN_SETTINGS, type PluginSettingsInput, type PluginSettingsView } from "@hx-aioa/protocol";
import { GET, PUT } from "../constants";
import { type ReqCtx, ROOM, type Route, route } from "../core";
import { fail, json, readJson } from "../http";
import { acct, pluginParam } from "./allow-common";

// 这个账号能看到的设置项: 插件已放行且本账号能用 (启用与否都能改, 启用后立刻生效)
const declOf = (c: ReqCtx, uid: string, id: string) => (c.core.kernel.usable(uid, id) ? (c.core.kernel.get(id)?.manifest.contributes?.settings ?? []) : null);
const notAllowed = (id: string) => fail(404, `插件 ${id} 没有放行`, "not_found");

function view(c: ReqCtx, uid: string, id: string): Response {
  const decl = declOf(c, uid, id);
  if (!decl) return notAllowed(id);
  return json({ plugin: id, items: c.core.psettings.items(uid, id, decl) } satisfies PluginSettingsView);
}

async function put(c: ReqCtx): Promise<Response> {
  const uid = acct(c);
  const id = pluginParam(c);
  const decl = declOf(c, uid, id);
  if (!decl) return notAllowed(id);
  const b = (await readJson(c.req)) as Partial<PluginSettingsInput> | undefined;
  if (!b || typeof b.values !== "object" || b.values === null || Array.isArray(b.values)) return fail(400, "要写 values: { 设置 id: 值 }");
  const err = c.core.psettings.put(uid, id, decl, b.values);
  return err ? fail(400, err) : view(c, uid, id);
}

export const SETTINGS_ROUTES: Route[] = [route(GET, PATH_PLUGIN_SETTINGS, ROOM, (c) => view(c, acct(c), pluginParam(c))), route(PUT, PATH_PLUGIN_SETTINGS, ROOM, put)];
