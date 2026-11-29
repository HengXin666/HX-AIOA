import { GH_PLUGIN_ID } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GhService } from "./service";

/** GitHub 授权只有一份 (主人的令牌), 跟主人的启用状态走; 只查内核内存, 不查库。 */
export const ghOn = (core: Core): boolean => core.l2a.on(GH_PLUGIN_ID);

/** 插件服务实例 (第一次用到才建表)。 */
export const ghOf = (core: Core): GhService => core.l2a.get(GH_PLUGIN_ID);


