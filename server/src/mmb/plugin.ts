import { MMB_PLUGIN } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.mmb/plugin.json";
import { defineServerPlugin } from "../plugins/sdk/types";
import { MMB_ROUTES } from "./api";
import { MmbService } from "./service";

/** 慢慢买比价监控: 数据按账号存在 pdata, 采集器在部署外 (私有); 子号也要能用, 清单放官方源。 */
export const mmbPlugin = defineServerPlugin({
  id: MMB_PLUGIN,
  scope: "account",
  manifest,
  create: (ctx) => new MmbService(ctx.core),
  // 采集器的接口按 key 判主人, 不跟某个账号的启用走
  routes: () => MMB_ROUTES.map((r) => ({ ...r, gate: "none" as const })),
});
