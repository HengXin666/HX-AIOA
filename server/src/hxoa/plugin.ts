import { HXOA_PLUGIN } from "@hx-aioa/protocol";
import { defineServerPlugin } from "../plugins/sdk/types";
import { HXOA_ROUTES } from "./api";
import { HxoaService } from "./service";

/** hxoa 接入: 远程工作区的管理令牌只存服务端, 主人经这里转发管理接口。清单在私有源, 不随部署打包。 */
export const hxoaPlugin = defineServerPlugin({
  id: HXOA_PLUGIN,
  scope: "owner",
  // 清单在私有源, 不随部署打包; 代码要连主人配置的任意 hxoa 地址, 随代码一起声明出网权限
  manifest: { permissions: ["net:*"] },
  create: (ctx) => new HxoaService(ctx.env, ctx.sql, ctx.fetch),
  routes: () => HXOA_ROUTES,
  purge: (svc) => svc.purge(),
});
