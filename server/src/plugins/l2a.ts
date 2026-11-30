import { L2A_TENANCY, isL2a, sameTenancy, tenancyLabel, type PluginManifest, type PluginTenancy } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { dropSharePlugin } from "./share-svc";

/** 停用并清除: 清这个账号在服务端插件里的数据 (pdata 另由内核清), 连同它在该插件下拥有的与收到的共享 (#204)。 */
export const purgeL2a = async (core: Core, uid: string, id: string): Promise<number> => dropSharePlugin(core, uid, id) + (await core.l2a.purge(uid, id));

/** 插件的使用范围与数据归属 (#198): 服务端插件以部署代码登记的为准, 其余看放行时的清单。 */
export const tenancyOf = (core: Core, id: string): PluginTenancy | undefined => (isL2a(id) ? L2A_TENANCY[id] : core.kernel.get(id)?.manifest.tenancy);

/** 服务端插件的清单声明与部署代码不一致时的说明; 一致或没声明返回 null (没声明的由市场 CI 拦)。 */
export function tenancyMismatch(m: PluginManifest): string | null {
  if (!isL2a(m.id) || !m.tenancy) return null;
  const code = L2A_TENANCY[m.id];
  return sameTenancy(m.tenancy, code) ? null : `${m.id} 清单写的是 "${tenancyLabel(m.tenancy)}", 这次部署的代码是 "${tenancyLabel(code)}", 先改一致再放行`;
}
