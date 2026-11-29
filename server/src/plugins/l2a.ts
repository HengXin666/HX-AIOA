import { isL2a } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { SERVER_PLUGINS } from "./registry";

/** 服务端插件的数据归整个部署 (只看主人的启用), 而不是按账号。 */
export const ownedByDeploy = (id: string): boolean => isL2a(id) && SERVER_PLUGINS[id].scope === "owner";

/** 停用并清除: 部署级数据只有主人停用时才清 (pdata 另由内核清)。 */
export const purgeL2a = (core: Core, uid: string, id: string): Promise<number> => core.l2a.purge(uid, id);
