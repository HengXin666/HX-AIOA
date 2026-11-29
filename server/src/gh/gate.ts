import { GH_PLUGIN_ID, GH_SERVICE, type PluginManifest } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GhService } from "./service";

/** GitHub 授权只有一份 (主人的令牌), 跟主人的启用状态走; 只查内核内存, 不查库。 */
export const ghOn = (core: Core): boolean => core.l2a.on(GH_PLUGIN_ID);

/** 插件服务实例 (第一次用到才建表)。 */
export const ghOf = (core: Core): GhService => core.l2a.get(GH_PLUGIN_ID);

// 旧清单用 deps 写依赖, 照样算
const legacyDep = (m: PluginManifest | undefined): boolean => !!m?.deps?.some((d) => d.id === GH_PLUGIN_ID);

/** 插件清单 (白名单快照) 声明了要用 GitHub issue 服务, 且主人这里有提供者。 */
export const usesGh = (core: Core, pluginId: string): boolean =>
  ghOn(core) && (core.l2a.grants(core.users.ownerId(), pluginId, GH_SERVICE) || legacyDep(core.kernel.get(pluginId)?.manifest));
