import { L2A_TENANCY, isL2a, sameTenancy, tenancyLabel, type PluginManifest, type PluginTenancy } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { SERVER_PLUGINS } from "./registry";

/** 服务端插件的数据归整个部署 (只看主人的启用), 而不是按账号。 */
export const ownedByDeploy = (id: string): boolean => isL2a(id) && SERVER_PLUGINS[id].scope === "owner";

/** 停用并清除: 部署级数据只有主人停用时才清 (pdata 另由内核清)。 */
export const purgeL2a = (core: Core, uid: string, id: string): Promise<number> => core.l2a.purge(uid, id);

/** 插件的使用范围与数据归属 (#198): 服务端插件以部署代码登记的为准, 其余看放行时的清单。 */
export const tenancyOf = (core: Core, id: string): PluginTenancy | undefined => (isL2a(id) ? L2A_TENANCY[id] : core.kernel.get(id)?.manifest.tenancy);

/** 只供主人: 子号不能放行, 不能启用。 */
export const ownerOnly = (core: Core, id: string): boolean => tenancyOf(core, id)?.audience === "owner";

/** 服务端插件的清单声明与部署代码不一致时的说明; 一致或没声明返回 null (没声明的由市场 CI 拦)。 */
export function tenancyMismatch(m: PluginManifest): string | null {
  if (!isL2a(m.id) || !m.tenancy) return null;
  const code = L2A_TENANCY[m.id];
  return sameTenancy(m.tenancy, code) ? null : `${m.id} 清单写的是 "${tenancyLabel(m.tenancy)}", 这次部署的代码是 "${tenancyLabel(code)}", 先改一致再放行`;
}
