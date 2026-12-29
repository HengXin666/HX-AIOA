import { CAP_AGENT_GATEWAY, groupPath } from "@hx-aioa/protocol";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import type { Core } from "../core";
import { capOn } from "../plugins/caps";
import type { CrPoolOption, CrPoolOut } from "./points";

// 选人范围的候选 (#2273 r8, 切点 codereview.pool.options 的 core): 账号每个网关的分组, 值是分组 id (按 id 只命中它所在的网关), 名字带网关与上级路径
const PATH_SEP = " / ";

/** 账号网关里的全部分组; 没装云 Agent 或某个网关读不到时那部分不列, 记进 errors。 */
export async function poolOptionsCore(core: Core, uid: string): Promise<CrPoolOut> {
  const hub = capOn<CloudAgentHub>(core, CAP_AGENT_GATEWAY, uid);
  if (!hub) return { options: [] };
  const svc = hub.of(uid);
  const errors: string[] = [];
  const lists = await Promise.all(
    (await svc.list()).map(async (gw): Promise<CrPoolOption[]> => {
      try {
        const ws = await svc.workspace(gw.id);
        return ws.groups.map((g) => ({ value: g.id, label: [gw.name, ...groupPath(ws.groups, g.id)].join(PATH_SEP) }));
      } catch (e) {
        errors.push(`${gw.name}: ${e instanceof Error ? e.message : String(e)}`);
        return [];
      }
    }),
  );
  const options = lists.flat().sort((a, b) => a.label.localeCompare(b.label, "zh"));
  return { options, ...(errors.length ? { errors } : {}) };
}
