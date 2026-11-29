import { CLOUD_AGENT_PLUGIN } from "@hx-aioa/protocol";
import { defineServerPlugin } from "../plugins/sdk/types";
import { CLOUD_AGENT_ROUTES } from "./api";
import { CloudAgentService } from "./service";

/**
 * 云 Agent 网关: 访问令牌只存服务端, 主人经这里管理接入, 分组, 对话与额度。
 * 清单在私有源, 不随部署打包; 网关地址由主人配置, 随代码声明 net:* (出网仍只走 ctx.fetch)。
 * 不挂长连接, 不长等: 发送只等受理, 回复由调用方按 messageId 轮询。
 */
export const cloudAgentPlugin = defineServerPlugin({
  id: CLOUD_AGENT_PLUGIN,
  scope: "owner",
  manifest: { permissions: ["net:*"] },
  create: (ctx) => new CloudAgentService(ctx.env, ctx.sql, ctx.table("gateway"), ctx.fetch),
  routes: () => CLOUD_AGENT_ROUTES,
  purge: (svc) => svc.purge(),
});
