import { CA_REGISTRY_TTL_S, type CloudAgentRegistry, type CloudRegistryGateway, caRegistryRev } from "@hx-aioa/protocol";
import type { CloudAgentService } from "./service";

/** 登记清单 (#1737 P1): 只读本地接入行 (内存缓存), 不打网关, 不带令牌。 */
export async function registryOf(svc: CloudAgentService): Promise<CloudAgentRegistry> {
  const gateways = (await svc.list()).map((g): CloudRegistryGateway => ({ id: g.id, name: g.name, base: g.base, role: "owner", ...(g.notify?.enabled ? { notify: true } : {}) }));
  return { rev: caRegistryRev(gateways), ttl: CA_REGISTRY_TTL_S, gateways };
}

/** 还有接入没订上回调 (注册失败或没问过运行事件): 后台提醒常开靠它补注册, 都订上了就不碰网关。 */
export const notifyPending = (gateways: Array<{ notify?: { enabled: boolean; runEvents?: boolean } }>): boolean => gateways.some((g) => !g.notify?.enabled || g.notify.runEvents === undefined);
