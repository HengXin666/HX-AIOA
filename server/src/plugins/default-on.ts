import { PATH_PLUGIN_DEFAULT_ON, type PluginDefaultOnSet, type PluginUpdateFrame } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, PUT } from "../constants";
import { ROOM, type Core, type ReqCtx, type Route, route } from "../core";
import { ApiFail, fail, json } from "../http";
import { acct, pluginParam } from "./allow-common";
import { pushPlugin, toAccount } from "./notify";

/**
 * 新账号/成员默认启用: 主人对某个已放行插件打开后, 从没自己启用或停用过它的成员账号自动启用 (主人自己不算)。
 * 打开时给现有成员补一次, 之后新账号注册时再补; 账号自己点过停用的永远不再替它开。依赖没满足的跳过。返回补上的个数。
 */
export function applyDefaultOn(core: Core, uids: string[], only?: string): number {
  const owner = core.users.ownerId();
  let n = 0;
  for (const t of core.kernel.defaultTargets(uids.filter((u) => u !== owner), only)) {
    if (core.l2a.unmet(t.uid, t.id).length) continue;
    if (!core.kernel.setEnabled(t.uid, t.id, true)) continue;
    pushPlugin(core, t.id, "enabled", { uid: t.uid, version: core.kernel.get(t.id)!.meta.version });
    n++;
  }
  return n;
}

/** 部署里全部成员账号 (没有账号目录时为空)。 */
const memberIds = (core: Core): string[] => (core.users.list?.() ?? []).map((u) => u.id);

function owner(c: ReqCtx): string {
  const uid = acct(c);
  if (!c.who.owner) throw new ApiFail(403, CODE_FORBIDDEN, "只有主人能设置默认启用");
  return uid;
}

function set(c: ReqCtx, on: boolean): Response {
  owner(c);
  const id = pluginParam(c);
  if (!c.core.kernel.setDefaultOn(id, on)) return fail(404, `${id} 还没放行, 或是开发插件`, CODE_NOT_FOUND);
  const applied = on ? applyDefaultOn(c.core, memberIds(c.core), id) : 0;
  // 白名单标记变了: 让各端重拉列表 (不走 l2a 的变更钩子, 插件本身没变)
  toAccount(c.core, undefined, { t: "plugin_update", id, change: "updated" } satisfies PluginUpdateFrame);
  return json({ defaultOn: on, applied } satisfies PluginDefaultOnSet);
}

export const DEFAULT_ON_ROUTES: Route[] = [route(PUT, PATH_PLUGIN_DEFAULT_ON, ROOM, (c) => set(c, true)), route(DELETE, PATH_PLUGIN_DEFAULT_ON, ROOM, (c) => set(c, false))];
