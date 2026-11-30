import { GH_PLUGIN_ID } from "@hx-aioa/protocol";
import type { Core, Principal } from "../core";
import { dataAcctOf } from "../plugins/who";
import type { GhHub } from "./hub";
import type { GhService } from "./service";

/** GitHub 授权按账号独享 (#200): 给了 uid 看这个账号的启用, 不给看有没有任何账号启用; 只查内核内存, 不查库。 */
export const ghOn = (core: Core, uid?: string): boolean => core.l2a.on(GH_PLUGIN_ID, uid);

/** 插件服务实例 (第一次用到才建表)。 */
export const ghOf = (core: Core): GhHub => core.l2a.get(GH_PLUGIN_ID);

/** 请求方所属账号的 GitHub 授权: 主人与子号是自己的, key 用建它的账号的。 */
export const ghFor = (core: Core, who: Principal): GhService => ghOf(core).of(dataAcctOf(core, who));

/** 授权了且启用了插件的账号, 主人排第一 (同步待办时优先用主人的令牌)。 */
export function ghUsers(core: Core): string[] {
  const owner = core.users.ownerId();
  return ghOf(core)
    .authed()
    .filter((u) => ghOn(core, u))
    .sort((a, b) => Number(b === owner) - Number(a === owner));
}
