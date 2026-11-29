import { CODE_NOT_FOUND, ERR_NOT_FOUND } from "../../constants";
import type { Handler } from "../../core";
import { fail } from "../../http";

/** 插件没启用时当接口不存在; 先读掉请求体, 免得 workerd 报请求流未读完。 */
export async function pluginOff(req: Request): Promise<Response> {
  if (req.body && !req.bodyUsed) await req.arrayBuffer().catch(() => undefined);
  return fail(404, ERR_NOT_FOUND, CODE_NOT_FOUND);
}

export const gateWith = (on: (c: Parameters<Handler>[0]) => boolean, h: Handler): Handler => (c) => (on(c) ? h(c) : pluginOff(c.req));
