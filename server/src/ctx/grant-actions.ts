import { ACTIONS_POINT } from "@hx-aioa/protocol";
import type { Core } from "../core";

declare const GRANT_ACTIONS: unique symbol;
/** 令牌另可执行的写动作全名; 只有 pluginGrantActions 产出, GrantReq.actions 只收它, 请求体里的 actions 进不来。 */
export type GrantActions = readonly string[] & { readonly [GRANT_ACTIONS]: true };

/** 服务端插件颁令牌时 (#2273) 核对要放进令牌的写动作: 每条都要是发起颁发的插件 (plugin, 由调用方传自己的 ctx.id) 清单里标了 write 的动作, 否则抛错不颁。 */
export function pluginGrantActions(core: Core, plugin: string, names: readonly string[]): GrantActions {
  const own = (core.kernel.get(plugin)?.manifest.contributes?.[ACTIONS_POINT] ?? []) as { id: string; write?: boolean }[];
  for (const n of names) {
    if (!n.startsWith(`${plugin}.`) || !own.some((a) => a.id === n && a.write === true)) throw new Error(`${n} 不是插件 ${plugin} 清单里的写动作, 不能放进令牌`);
  }
  return [...new Set(names)] as unknown as GrantActions;
}
