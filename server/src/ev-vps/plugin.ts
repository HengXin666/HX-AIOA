import { EV_VPS_PLUGIN } from "@hx-aioa/protocol";
import type { GrantAdvices } from "../ctx/grant-points";
import { defineServerPlugin } from "../plugins/sdk/types";
import type { EvPoints } from "../store-ev";
import { EV_CORE } from "../store-ev-core";
import manifest from "./manifest.json";
import { EvVps } from "./vps";

// 每个 store.ev.* 切点同一层: 没配 EV_STORE_URL 的部署 (纯 CF) 只跑 core:
const aspects = Object.fromEntries(
  (Object.keys(EV_CORE) as (keyof EvPoints)[]).map((p) => [p, (svc: EvVps | null, jp: { point: keyof EvPoints; input: never }, next: () => Promise<never>) => (svc ? svc.run(jp.point, jp.input, next) : next())]),
) as unknown as GrantAdvices<EvVps | null>;

/** 群消息存主人 VPS (#1649): 挂在 store.ev.* 外面一层, 写先发 ev-store 服务, 不通落回 core: (CF) 并在恢复后回灌; 读先问热窗口, 再问 VPS 并上 CF 历史。 */
export const evVpsPlugin = defineServerPlugin({
  id: EV_VPS_PLUGIN,
  manifest,
  create: (ctx) => (ctx.env.EV_STORE_URL && ctx.env.EV_STORE_TOKEN ? new EvVps(ctx, ctx.env.EV_STORE_URL, ctx.env.EV_STORE_TOKEN) : null),
  aspects,
});
