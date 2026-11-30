import type { PluginTenancy } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_NOT_FOUND } from "../../constants";
import type { Handler, ReqCtx } from "../../core";
import { fail } from "../../http";

const drain = async (req: Request) => {
  if (req.body && !req.bodyUsed) await req.arrayBuffer().catch(() => undefined);
};

/** 插件没启用时当接口不存在; 先读掉请求体, 免得 workerd 报请求流未读完。 */
export async function pluginOff(req: Request): Promise<Response> {
  await drain(req);
  return fail(404, ERR_NOT_FOUND, CODE_NOT_FOUND);
}

export const gateWith = (on: (c: Parameters<Handler>[0]) => boolean, h: Handler): Handler => (c) => (on(c) ? h(c) : pluginOff(c.req));

const READ_METHODS = new Set(["GET", "HEAD"]);
export const ERR_OWNER_ONLY = "这个插件只供主人使用";
export const ERR_MEMBERS_READ = "这个插件的数据归主人, 子号只能看";

/**
 * 按清单 tenancy 拦子号 (#198): audience owner 的插件子号一律 403; 共用主人数据且子号只读的, 子号只能读,
 * 只碰调用者自己数据的路由 (own) 不受限。主人与 key 不在这里拦, 各路由自己的权限照常生效。
 */
export function tenancyDenied(t: PluginTenancy | undefined, own: boolean, c: ReqCtx): string | null {
  if (!t || c.who.owner || !c.who.member) return null;
  if (t.audience === "owner") return ERR_OWNER_ONLY;
  if (own || t.data !== "shared" || t.members === "write") return null;
  return READ_METHODS.has(c.req.method) ? null : ERR_MEMBERS_READ;
}

export const tenancyWith = (t: PluginTenancy | undefined, own: boolean, h: Handler): Handler => async (c) => {
  const why = tenancyDenied(t, own, c);
  if (!why) return h(c);
  await drain(c.req);
  return fail(403, why, CODE_FORBIDDEN);
};
